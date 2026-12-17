import { join } from "node:path";
import { createScreenReader } from "./capture/screen.js";
import { normalizeAddress, parseEvent } from "./collectors/hyprland/parse.js";
import { listen, request } from "./collectors/hyprland/socket.js";
import { Tracker } from "./collectors/hyprland/tracker.js";
import { startMedia } from "./collectors/media/collector.js";
import type { Config } from "./config/config.js";
import { type Effects, systemEffects } from "./consequences/effects.js";
import { Escalation } from "./consequences/escalation.js";
import { controlPath, serve } from "./control.js";
import { desktopNotifier, type Notifier } from "./notifications/notifier.js";
import { Analyzer } from "./scheduler/analyzer.js";
import { Session, type SessionState } from "./session/session.js";
import { watchIdle } from "./session/wayland-idle.js";
import type { ActivityStore } from "./storage/db.js";

const HEARTBEAT_MS = 10_000;
const LOCK_POLL_MS = 5000;
const PURGE_MS = 3_600_000;

export interface DaemonOptions {
  config: Config;
  store: ActivityStore;
  runtime: string;
  signature?: string;
  // Sem WAYLAND_DISPLAY não há detecção de inatividade.
  waylandDisplay?: string;
  log?: (message: string) => void;
  minDelayMs?: number;
  lockPollMs?: number;
  playerctl?: string;
  notifier?: Notifier;
  effects?: Effects;
  // Pasta do token de captura; sem ela não há captura.
  dataDir?: string;
}

const STATUS: Record<SessionState, string> = {
  active: "coletando",
  idle: "ocioso (sem contar tempo)",
  locked: "tela bloqueada (sem contar tempo)",
  suspended: "suspenso",
  paused_by_user: "pausado",
};

export async function startDaemon(options: DaemonOptions): Promise<() => void> {
  const { config, store, runtime, signature, log = () => {}, minDelayMs } = options;
  const { notifier = desktopNotifier, lockPollMs = LOCK_POLL_MS } = options;
  const tracker = new Tracker(store, config, undefined, log);
  let connected = false;
  let requests: string | undefined;
  let idleAvailable = false;
  let stopListening = () => {};
  let stopIdle = () => {};
  const timers: NodeJS.Timeout[] = [];
  let analysisTimer: NodeJS.Timeout | undefined;
  let media: ReturnType<typeof startMedia> | undefined;
  let stopped = false;

  const gate = (state: SessionState) => {
    tracker.setActive(state === "active");
    // Música continua com a pessoa ociosa ou com a tela bloqueada, se configurado; pausa para tudo.
    media?.setActive(state === "active" || (state !== "paused_by_user" && config.idle.trackMedia));
  };
  const session = new Session(store.periods, (state) => {
    gate(state);
    log(`estado: ${STATUS[state]}`);
    // Voltando à atividade, o ciclo recomeça do zero: nada atrasado é reposto.
    if (state === "active") schedule();
  });
  const effects = options.effects ?? systemEffects(signature);
  const escalation = config.consequences.enabled
    ? new Escalation({
        effects,
        notifier,
        recheck: () => analyzer.recheck(),
        recheckMs: config.consequences.recheckMinutes * 60_000,
        penaltySeconds: config.consequences.penaltySeconds,
        log,
      })
    : undefined;
  let stopActions = () => {};
  if (escalation) {
    // Sobra de uma queda do coletor: nunca deixar a tela presa em preto e branco.
    effects.release().catch(() => {});
    notifier
      .listen((event) => {
        if ("action" in event) escalation.onAction(event.id, event.action);
      })
      .then((off) => {
        stopActions = off;
        if (stopped) off();
      })
      .catch(() => log("não consegui ouvir o botão Já voltei"));
  }
  const analyzer = new Analyzer({
    screen:
      config.capture.enabled && options.dataDir
        ? createScreenReader({
            config,
            notifier,
            runtime,
            signature,
            dataDir: options.dataDir,
            isActive: () => !stopped && session.state === "active",
            pause: () => session.set("paused", true),
          })
        : undefined,
    config,
    store,
    notifier,
    escalation,
    // Depois de parar, um ciclo ainda em andamento não grava nem notifica.
    state: () => (stopped ? "paused_by_user" : session.state),
    log,
  });
  const schedule = () => {
    clearInterval(analysisTimer);
    if (!config.analysis.ruleBasedEnabled || stopped) return;
    analysisTimer = setInterval(() => {
      if (!stopped) void analyzer.run();
    }, config.general.intervalSeconds * 1000);
  };

  const stop = () => {
    for (const timer of timers) clearInterval(timer);
    clearInterval(analysisTimer);
    stopIdle();
    media?.stop();
    stopListening();
    stopActions();
    void escalation?.stop();
    tracker.end();
    session.end();
    server.close();
    store.close();
  };

  const stopOnce = () => {
    if (stopped) return;
    stopped = true;
    stop();
    log("encerrado");
  };

  const server = await serve(controlPath(runtime), (command) => {
    if (!config.general.allowPause && ["stop", "pause", "resume"].includes(command)) {
      return "recusado: pausar e parar estão desativados neste PC";
    }
    if (command === "stop") {
      setImmediate(stopOnce);
      return "parando";
    }
    if (command === "pause" || command === "resume") {
      session.set("paused", command === "pause");
      return STATUS[session.state];
    }
    if (!connected) return "rodando, sem conexão com o Hyprland";
    const warning = config.idle.enabled && !idleAvailable ? " (sem detecção de inatividade)" : "";
    return `${STATUS[session.state]}${warning}`;
  });

  const purge = () => store.purge(Date.now() - config.storage.retentionDays * 86_400_000);
  purge();
  media = startMedia(config, store.media, log, options.playerctl);

  const checkLock = () => {
    if (!requests) return;
    request(requests, "j/locked")
      .then((response) => {
        const { locked } = JSON.parse(response);
        if (!stopped && typeof locked === "boolean") session.set("locked", locked);
      })
      .catch(() => {}); // versão sem "locked" ou Hyprland caindo: mantém o último estado
  };

  timers.push(
    setInterval(purge, PURGE_MS),
    setInterval(checkLock, lockPollMs),
    setInterval(() => {
      if (session.tick()) schedule();
      tracker.beat();
      media?.beat();
    }, HEARTBEAT_MS),
  );
  schedule();

  if (config.idle.enabled && options.waylandDisplay) {
    stopIdle = watchIdle({
      socketPath: options.waylandDisplay.startsWith("/")
        ? options.waylandDisplay
        : join(runtime, options.waylandDisplay),
      timeoutMs: config.idle.idleAfterSeconds * 1000,
      onIdle: () => session.set("idle", true),
      onResume: () => {
        if (!stopped) session.set("idle", false);
      },
      onAvailability: (available) => {
        if (idleAvailable !== available) {
          log(`detecção de inatividade ${available ? "ligada" : "indisponível"}`);
        }
        idleAvailable = available;
      },
    });
  }

  stopListening = listen(
    { runtime, signature, minDelayMs },
    {
      onConnect: (instance) => {
        connected = true;
        requests = instance.requests;
        log("conectado ao Hyprland");
        checkLock();
        // Estado inicial: sem isto, nada é contado até a primeira troca de janela.
        request(instance.requests, "j/activewindow")
          .then((response) => {
            const window = JSON.parse(response);
            if (!stopped && connected && !tracker.isIdentified && window.address) {
              tracker.focus(
                normalizeAddress(window.address),
                window.class ?? "",
                window.title ?? "",
              );
            }
          })
          .catch(() => log("não consegui ler a janela atual; aguardando eventos"));
      },
      onLine: (line) => {
        const event = parseEvent(line);
        if (event) tracker.handle(event);
      },
      onDisconnect: () => {
        connected = false;
        requests = undefined;
        tracker.end();
        log("conexão perdida; tentando reconectar");
      },
    },
  );

  return stopOnce;
}
