import type { Config } from "../../config/config.js";
import { type Clock, type SegmentStore, systemClock, Timeline } from "../timeline.js";
import type { HyprEvent } from "./parse.js";
import { siteLabel } from "./sites.js";

export interface Identity {
  appClass: string;
  title: string | null;
}

export const HIDDEN = "(oculto)";

// Spinners de terminal trocam o título várias vezes por segundo; sem isto, viram mil segmentos.
const cleanTitle = (title: string): string => title.replace(/^[^\p{L}\p{N}]+/u, "").trim();

export function identify(appClass: string, title: string, config: Config): Identity {
  const lower = (value: string) => value.toLowerCase();
  // HIDDEN precisa continuar oculto quando o título da janela muda.
  if (
    appClass === HIDDEN ||
    config.privacy.blockedAppClasses.map(lower).includes(lower(appClass))
  ) {
    return { appClass: HIDDEN, title: null };
  }
  const name = appClass || "desconhecido";
  if (!config.storage.storeWindowTitles) {
    const label = config.storage.storeSiteLabels ? siteLabel(name, title) : null;
    return { appClass: name, title: label };
  }
  const clean = cleanTitle(title);
  const blocked = config.privacy.blockedTitleKeywords.some((word) =>
    lower(clean).includes(lower(word)),
  );
  return { appClass: name, title: clean !== "" && !blocked ? clean : null };
}

export class Tracker {
  private readonly timeline: Timeline<Identity>;
  private focused = "";
  private pending: { appClass: string; title: string } | undefined;
  // O que está em foco, mesmo quando nada é contado (ocioso, bloqueado, pausado).
  private identity: Identity | undefined;
  private active = true;

  constructor(
    store: SegmentStore<Identity>,
    private readonly config: Config,
    clock: Clock = systemClock,
    private readonly log: (message: string) => void = () => {},
  ) {
    this.timeline = new Timeline(
      store,
      (a, b) => a.appClass === b.appClass && a.title === b.title,
      clock,
    );
  }

  handle(event: HyprEvent): void {
    this.beat();
    switch (event.type) {
      case "activewindow":
        this.pending = { appClass: event.appClass, title: event.title };
        return;
      case "activewindowv2": {
        const window = this.pending;
        this.pending = undefined;
        if (window) this.focus(event.address, window.appClass, window.title);
        return;
      }
      case "windowtitlev2":
        if (event.address === this.focused && this.identity) {
          this.switchTo(identify(this.identity.appClass, event.title, this.config));
        }
        return;
      case "closewindow":
        this.log("janela fechada");
        if (event.address === this.focused) this.end();
        return;
      case "openwindow":
        this.log(`janela aberta: ${identify(event.appClass, "", this.config).appClass}`);
        return;
      case "workspace":
        this.log(`workspace: ${event.name}`);
        return;
    }
  }

  focus(address: string, appClass: string, title: string): void {
    if (!address) {
      this.end(); // área de trabalho vazia
      return;
    }
    this.focused = address;
    this.switchTo(identify(appClass, title, this.config));
  }

  get isIdentified(): boolean {
    return this.focused !== "";
  }

  beat(): void {
    if (this.timeline.beat()) this.log("suspensão detectada; intervalo descartado");
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.beat();
    this.active = active;
    if (!active) this.timeline.end();
    else if (this.identity) this.switchTo(this.identity);
  }

  end(): void {
    this.timeline.end();
    this.identity = undefined;
    this.focused = "";
    this.pending = undefined;
  }

  private switchTo(identity: Identity): void {
    this.identity = identity;
    if (!this.active) return;
    if (this.timeline.switchTo(identity)) this.log(`foco: ${identity.appClass}`);
  }
}
