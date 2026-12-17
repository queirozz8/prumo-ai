import { createConnection, type Socket } from "node:net";

// Cliente mínimo de ext-idle-notify-v1: o compositor avisa quando não há entrada.
// Não lê teclas nem /dev/input, e respeita quem inibe a inatividade (um vídeo, uma aula).

export interface IdleWatchOptions {
  socketPath: string;
  timeoutMs: number;
  onIdle(): void;
  onResume(): void;
  onAvailability(available: boolean): void;
  minDelayMs?: number;
}

const DISPLAY = 1;
const REGISTRY = 2;
const GLOBALS_DONE = 3;
const SEAT = 4;
const NOTIFIER = 5;
const NOTIFICATION = 6;
const BOUND_DONE = 7;

export const uint = (value: number): Buffer => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
};

export const str = (value: string): Buffer => {
  const length = Buffer.byteLength(value) + 1;
  const buffer = Buffer.alloc(4 + Math.ceil(length / 4) * 4);
  buffer.writeUInt32LE(length);
  buffer.write(value, 4);
  return buffer;
};

export const message = (object: number, opcode: number, ...args: Buffer[]): Buffer => {
  const body = Buffer.concat(args);
  return Buffer.concat([uint(object), uint(((8 + body.length) << 16) | opcode), body]);
};

export function watchIdle(options: IdleWatchOptions): () => void {
  const { socketPath, timeoutMs, onIdle, onResume, onAvailability, minDelayMs = 1000 } = options;
  let stopped = false;
  let delay = minDelayMs;
  let timer: NodeJS.Timeout | undefined;
  let socket: Socket | undefined;

  const connect = () => {
    let buffer = Buffer.alloc(0);
    let seat: number | undefined;
    let notifier: number | undefined;
    let unsupported = false;
    const current = createConnection(socketPath);
    socket = current;

    const handle = (object: number, opcode: number, body: Buffer) => {
      if (object === DISPLAY && opcode === 0) {
        current.destroy(); // erro de protocolo
        return;
      }
      if (object === REGISTRY && opcode === 0) {
        const name = body.readUInt32LE(0);
        const length = body.readUInt32LE(4);
        const iface = body.toString("utf8", 8, 8 + length - 1);
        if (iface === "wl_seat") seat ??= name;
        if (iface === "ext_idle_notifier_v1") notifier = name;
        return;
      }
      if (object === GLOBALS_DONE) {
        if (seat === undefined || notifier === undefined) {
          unsupported = true;
          current.destroy();
          return;
        }
        const bind = (name: number, iface: string, id: number) =>
          message(REGISTRY, 0, uint(name), str(iface), uint(1), uint(id));
        current.write(
          Buffer.concat([
            bind(seat, "wl_seat", SEAT),
            bind(notifier, "ext_idle_notifier_v1", NOTIFIER),
            message(NOTIFIER, 1, uint(NOTIFICATION), uint(timeoutMs), uint(SEAT)),
            message(DISPLAY, 0, uint(BOUND_DONE)),
          ]),
        );
        return;
      }
      if (object === BOUND_DONE) {
        delay = minDelayMs;
        onAvailability(true);
        return;
      }
      if (object === NOTIFICATION) {
        if (opcode === 0) onIdle();
        if (opcode === 1) onResume();
      }
    };

    current.on("connect", () => {
      current.write(
        Buffer.concat([
          message(DISPLAY, 1, uint(REGISTRY)),
          message(DISPLAY, 0, uint(GLOBALS_DONE)),
        ]),
      );
    });
    current.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 8) {
        const word = buffer.readUInt32LE(4);
        const size = word >>> 16;
        if (size < 8) return current.destroy();
        if (buffer.length < size) break;
        handle(buffer.readUInt32LE(0), word & 0xffff, buffer.subarray(8, size));
        buffer = buffer.subarray(size);
      }
    });
    current.on("error", () => {}); // o "close" cuida do resto
    current.on("close", () => {
      if (stopped) return;
      onAvailability(false);
      onResume(); // sem sinal não dá para afirmar que está ocioso
      if (unsupported) return;
      timer = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30_000);
    });
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.destroy();
  };
}
