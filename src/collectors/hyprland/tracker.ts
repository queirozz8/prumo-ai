import type { Config } from "../../config/config.js";
import type { HyprEvent } from "./parse.js";

export interface Identity {
  appClass: string;
  title: string | null;
}

export interface SegmentStore {
  open(identity: Identity, wallMs: number): number;
  update(id: number, endedWallMs: number, durationMs: number): void;
}

export interface Clock {
  wall(): number;
  mono(): number;
}

export const systemClock: Clock = {
  wall: () => Date.now(),
  mono: () => Number(process.hrtime.bigint() / 1_000_000n),
};

export const HIDDEN = "(oculto)";
const SUSPEND_GAP_MS = 5000;

// Spinners de terminal trocam o título várias vezes por segundo; sem isto, viram mil segmentos.
const cleanTitle = (title: string): string => title.replace(/^[^\p{L}\p{N}]+/u, "").trim();

export function identify(appClass: string, title: string, config: Config): Identity {
  const lower = (value: string) => value.toLowerCase();
  if (config.privacy.blockedAppClasses.map(lower).includes(lower(appClass))) {
    return { appClass: HIDDEN, title: null };
  }
  const clean = cleanTitle(title);
  const blocked = config.privacy.blockedTitleKeywords.some((word) =>
    lower(clean).includes(lower(word)),
  );
  const keep = config.storage.storeWindowTitles && clean !== "" && !blocked;
  return { appClass: appClass || "desconhecido", title: keep ? clean : null };
}

interface OpenSegment {
  id: number;
  identity: Identity;
  startedWall: number;
  startedMono: number;
}

export class Tracker {
  private segment: OpenSegment | undefined;
  private focused = "";
  private pending: { appClass: string; title: string } | undefined;
  private lastWall: number;
  private lastMono: number;

  constructor(
    private readonly store: SegmentStore,
    private readonly config: Config,
    private readonly clock: Clock = systemClock,
    private readonly log: (message: string) => void = () => {},
  ) {
    this.lastWall = clock.wall();
    this.lastMono = clock.mono();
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
        if (event.address === this.focused && this.segment) {
          this.switchTo(identify(this.segment.identity.appClass, event.title, this.config));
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
    return this.segment !== undefined || this.focused !== "";
  }

  // Grava o andamento. O relógio monotônico para na suspensão e o de parede não:
  // a diferença entre os dois denuncia o sono, que não pode contar como uso.
  beat(): void {
    const wall = this.clock.wall();
    const mono = this.clock.mono();
    const slept = wall - this.lastWall - (mono - this.lastMono) > SUSPEND_GAP_MS;
    if (slept && this.segment) {
      const { identity } = this.segment;
      this.persist(this.lastWall, this.lastMono);
      this.segment = undefined;
      this.lastWall = wall;
      this.lastMono = mono;
      this.switchTo(identity);
      this.log("suspensão detectada; intervalo descartado");
      return;
    }
    this.lastWall = wall;
    this.lastMono = mono;
    this.persist(wall, mono);
  }

  end(): void {
    this.persist(this.clock.wall(), this.clock.mono());
    this.segment = undefined;
    this.focused = "";
    this.pending = undefined;
  }

  private persist(wall: number, mono: number): void {
    if (this.segment) this.store.update(this.segment.id, wall, mono - this.segment.startedMono);
  }

  private switchTo(identity: Identity): void {
    const current = this.segment?.identity;
    if (current?.appClass === identity.appClass && current.title === identity.title) return;
    this.persist(this.clock.wall(), this.clock.mono());
    const startedWall = this.clock.wall();
    this.segment = {
      id: this.store.open(identity, startedWall),
      identity,
      startedWall,
      startedMono: this.clock.mono(),
    };
    this.log(`foco: ${identity.appClass}`);
  }
}
