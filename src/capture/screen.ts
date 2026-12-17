import { existsSync } from "node:fs";
import { findInstances, request } from "../collectors/hyprland/socket.js";
import type { Config } from "../config/config.js";
import type { Notifier } from "../notifications/notifier.js";
import { warnBeforeCapture } from "../privacy/capture-warning.js";
import { findSecret } from "../privacy/secrets.js";
import { type Grab, grabFrame, readText, tokenPath } from "./frame.js";

export type ScreenText = { text: string; titles: string[] } | { skipped: string };
export type ScreenReader = () => Promise<ScreenText>;

export interface VisibleWindow {
  appClass: string;
  title: string;
}

export interface ScreenOptions {
  config: Config;
  notifier: Notifier;
  dataDir: string;
  runtime: string;
  signature?: string;
  isActive: () => boolean;
  pause: () => void;
  windows?: () => Promise<VisibleWindow[]>;
  grab?: () => Promise<Grab>;
  ocr?: (png: Buffer) => Promise<string>;
  wait?: (ms: number) => Promise<unknown>;
  authorized?: () => boolean;
}

interface Workspace {
  id: number;
}

// Todas as janelas à vista, não só a focada: o frame pega a tela inteira.
export async function visibleWindows(
  runtime: string,
  signature?: string,
): Promise<VisibleWindow[]> {
  const instance = findInstances(runtime, signature)[0];
  if (!instance) throw new Error("Hyprland não encontrado");
  const ask = async (command: string) => JSON.parse(await request(instance.requests, command));
  const monitors: Array<{ activeWorkspace: Workspace; specialWorkspace?: Workspace }> =
    await ask("j/monitors");
  const shown = new Set(
    monitors.flatMap((m) => [m.activeWorkspace.id, m.specialWorkspace?.id ?? 0]).filter(Boolean),
  );
  const clients: Array<{
    class: string;
    title: string;
    mapped: boolean;
    hidden: boolean;
    workspace: Workspace;
    focusHistoryID: number;
  }> = await ask("j/clients");
  return (
    clients
      .filter((c) => c.mapped && !c.hidden && shown.has(c.workspace.id))
      // A janela em foco primeiro.
      .sort((a, b) => a.focusHistoryID - b.focusHistoryID)
      .map((c) => ({ appClass: c.class, title: c.title }))
  );
}

export function isSensitive(windows: VisibleWindow[], config: Config): boolean {
  const apps = config.privacy.blockedAppClasses.map((name) => name.toLowerCase());
  const words = [...config.privacy.blockedTitleKeywords, ...config.capture.skipTitleKeywords].map(
    (word) => word.toLowerCase(),
  );
  return windows.some(({ appClass, title }) => {
    const text = `${appClass} ${title}`.toLowerCase();
    return apps.includes(appClass.toLowerCase()) || words.some((word) => text.includes(word));
  });
}

export function createScreenReader(options: ScreenOptions): ScreenReader {
  const { config, notifier, isActive, pause, wait } = options;
  const windows = options.windows ?? (() => visibleWindows(options.runtime, options.signature));
  const grab = options.grab ?? (() => grabFrame(tokenPath(options.dataDir)));
  const ocr = options.ocr ?? readText;
  const authorized = options.authorized ?? (() => existsSync(tokenPath(options.dataDir)));
  const sensitive = async () => isSensitive(await windows(), config);
  const BLOCKED = { skipped: "janela sensível à vista" };
  const { ollamaEnabled, ollamaModel } = config.analysis;
  // O aviso diz para onde o texto vai.
  const body =
    ollamaEnabled && ollamaModel && config.capture.sendTextToLlm
      ? "Vou ler a tela uma vez, e a IA deste PC (LLM) pode ver o texto. A imagem não é salva."
      : "O Prumo AI vai ler a tela uma vez. A imagem não é salva.";

  return async () => {
    try {
      // Sem permissão não há captura, então também não há aviso.
      if (!authorized()) return { skipped: "captura sem autorização (pnpm autorizar-captura)" };
      if (await sensitive()) return BLOCKED;
      const warning = await warnBeforeCapture(
        notifier,
        config.general.preCaptureWarningSeconds,
        body,
        wait,
        config.general.allowPause,
      );
      if (warning === "paused") pause();
      if (warning !== "proceed") return { skipped: `aviso: ${warning}` };
      // Em 5 segundos dá para trocar de janela ou pausar.
      if (!isActive()) return { skipped: "monitoramento parado ou usuário ausente" };
      const shown = await windows();
      if (isSensitive(shown, config)) return BLOCKED;
      const frame = await grab();
      if ("error" in frame) return { skipped: frame.error };
      let text: string;
      try {
        text = await ocr(frame.png);
      } finally {
        frame.png.fill(0);
      }
      const secret = findSecret(text);
      const titles = shown.map((window) => window.title).filter(Boolean);
      return secret ? { skipped: `possível segredo na tela (${secret})` } : { text, titles };
    } catch (error) {
      return { skipped: (error as Error).message };
    }
  };
}

// Duas palavras de estudo diferentes; uma só aparece em qualquer lista de vídeos.
export function looksLikeStudy(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.filter((word) => lower.includes(word.toLowerCase())).length >= 2;
}
