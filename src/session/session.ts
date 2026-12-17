import { type Clock, type SegmentStore, systemClock, Timeline } from "../collectors/timeline.js";

export type SessionState = "active" | "idle" | "locked" | "suspended" | "paused_by_user";

const SUSPEND_GAP_MS = 5000;

// Junta os sinais num estado só e registra os períodos em que não houve uso.
export class Session {
  private readonly flags = { idle: false, locked: false, paused: false };
  private readonly periods: Timeline<SessionState>;
  private lastWall: number;
  private lastMono: number;

  constructor(
    private readonly store: SegmentStore<SessionState>,
    private readonly onChange: (state: SessionState) => void = () => {},
    private readonly clock: Clock = systemClock,
  ) {
    this.periods = new Timeline(store, (a, b) => a === b, clock);
    this.lastWall = clock.wall();
    this.lastMono = clock.mono();
  }

  get state(): SessionState {
    if (this.flags.paused) return "paused_by_user";
    if (this.flags.locked) return "locked";
    return this.flags.idle ? "idle" : "active";
  }

  set(flag: keyof Session["flags"], value: boolean): void {
    if (this.flags[flag] === value) return;
    this.tick();
    const before = this.state;
    this.flags[flag] = value;
    const after = this.state;
    if (before === after) return;
    if (after === "active") this.periods.end();
    else this.periods.switchTo(after);
    this.onChange(after);
  }

  // Devolve true quando o computador dormiu desde a última chamada.
  tick(): boolean {
    const wall = this.clock.wall();
    const mono = this.clock.mono();
    const slept = wall - this.lastWall - (mono - this.lastMono) > SUSPEND_GAP_MS;
    if (slept) {
      const id = this.store.open("suspended", this.lastWall);
      this.store.update(id, wall, wall - this.lastWall);
    }
    this.lastWall = wall;
    this.lastMono = mono;
    this.periods.beat();
    return slept;
  }

  end(): void {
    this.tick();
    this.periods.end();
  }
}
