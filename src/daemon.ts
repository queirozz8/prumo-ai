import { normalizeAddress, parseEvent } from "./collectors/hyprland/parse.js";
import { listen, request } from "./collectors/hyprland/socket.js";
import { Tracker } from "./collectors/hyprland/tracker.js";
import type { Config } from "./config/config.js";
import { controlPath, serve } from "./control.js";
import type { ActivityStore } from "./storage/db.js";

const HEARTBEAT_MS = 10_000;
const PURGE_MS = 3_600_000;

export interface DaemonOptions {
  config: Config;
  store: ActivityStore;
  runtime: string;
  signature?: string;
  log?: (message: string) => void;
  minDelayMs?: number;
}

export async function startDaemon(options: DaemonOptions): Promise<() => void> {
  const { config, store, runtime, signature, log = () => {}, minDelayMs } = options;
  const tracker = new Tracker(store, config, undefined, log);
  let connected = false;
  let stopListening = () => {};
  let heartbeat: NodeJS.Timeout | undefined;
  let purger: NodeJS.Timeout | undefined;

  const stop = () => {
    clearInterval(heartbeat);
    clearInterval(purger);
    stopListening();
    tracker.end();
    server.close();
    store.close();
  };

  let stopped = false;
  const stopOnce = () => {
    if (stopped) return;
    stopped = true;
    stop();
    log("encerrado");
  };

  const server = await serve(controlPath(runtime), (command) => {
    if (command === "stop") {
      setImmediate(stopOnce);
      return "parando";
    }
    return connected ? "coletando" : "rodando, sem conexão com o Hyprland";
  });

  const purge = () => store.purge(Date.now() - config.storage.retentionDays * 86_400_000);
  purge();
  purger = setInterval(purge, PURGE_MS);
  heartbeat = setInterval(() => tracker.beat(), HEARTBEAT_MS);

  stopListening = listen(
    { runtime, signature, minDelayMs },
    {
      onConnect: (instance) => {
        connected = true;
        log("conectado ao Hyprland");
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
        tracker.end();
        log("conexão perdida; tentando reconectar");
      },
    },
  );

  return stopOnce;
}
