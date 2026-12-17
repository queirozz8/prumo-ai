export interface SegmentStore<T> {
  open(value: T, wallMs: number): number;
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

const SUSPEND_GAP_MS = 5000;

// Uma sequência de trechos com duração: serve tanto para janelas quanto para música.
export class Timeline<T> {
  private segment: { id: number; value: T; startedMono: number } | undefined;
  private lastWall: number;
  private lastMono: number;

  constructor(
    private readonly store: SegmentStore<T>,
    private readonly same: (a: T, b: T) => boolean,
    private readonly clock: Clock = systemClock,
  ) {
    this.lastWall = clock.wall();
    this.lastMono = clock.mono();
  }

  get current(): T | undefined {
    return this.segment?.value;
  }

  // Abre um trecho novo só quando o conteúdo muda.
  switchTo(value: T): boolean {
    if (this.segment && this.same(this.segment.value, value)) return false;
    this.persist(this.clock.wall(), this.clock.mono());
    this.start(value);
    return true;
  }

  // Grava o andamento. O relógio monotônico para na suspensão e o de parede não:
  // a diferença entre os dois denuncia o sono, que não pode contar como uso.
  beat(): boolean {
    const wall = this.clock.wall();
    const mono = this.clock.mono();
    const slept = wall - this.lastWall - (mono - this.lastMono) > SUSPEND_GAP_MS;
    if (slept && this.segment) {
      const { value } = this.segment;
      this.persist(this.lastWall, this.lastMono);
      this.lastWall = wall;
      this.lastMono = mono;
      this.start(value);
      return true;
    }
    this.lastWall = wall;
    this.lastMono = mono;
    this.persist(wall, mono);
    return false;
  }

  end(): void {
    this.persist(this.clock.wall(), this.clock.mono());
    this.segment = undefined;
  }

  private start(value: T): void {
    this.segment = {
      id: this.store.open(value, this.clock.wall()),
      value,
      startedMono: this.clock.mono(),
    };
  }

  private persist(wall: number, mono: number): void {
    if (this.segment) this.store.update(this.segment.id, wall, mono - this.segment.startedMono);
  }
}
