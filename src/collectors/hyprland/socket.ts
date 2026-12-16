import { readdirSync, statSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { join } from "node:path";

export interface HyprInstance {
  events: string;
  requests: string;
}

// Depois de um reinício do Hyprland a assinatura muda, e a variável de ambiente fica velha.
export function findInstances(runtime: string, signature?: string): HyprInstance[] {
  const base = join(runtime, "hypr");
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return [];
  }
  return names
    .flatMap((name) => {
      const events = join(base, name, ".socket2.sock");
      try {
        const mtime = statSync(events).mtimeMs;
        return [{ name, mtime, events, requests: join(base, name, ".socket.sock") }];
      } catch {
        return [];
      }
    })
    .sort(
      (a, b) => Number(b.name === signature) - Number(a.name === signature) || b.mtime - a.mtime,
    )
    .map(({ events, requests }) => ({ events, requests }));
}

export function request(path: string, command: string, timeoutMs = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    let response = "";
    socket.setEncoding("utf8");
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error("tempo esgotado")));
    socket.on("connect", () => socket.write(command));
    socket.on("data", (chunk) => {
      response += chunk;
    });
    socket.on("error", reject);
    socket.on("close", () => resolve(response));
  });
}

export interface ListenerHandlers {
  onConnect(instance: HyprInstance): void;
  onLine(line: string): void;
  onDisconnect(): void;
}

export interface ListenerOptions {
  runtime: string;
  signature?: string;
  minDelayMs?: number;
  maxDelayMs?: number;
}

export function listen(options: ListenerOptions, handlers: ListenerHandlers): () => void {
  const { runtime, signature, minDelayMs = 1000, maxDelayMs = 30_000 } = options;
  let delay = minDelayMs;
  let attempt = 0;
  let stopped = false;
  let socket: Socket | undefined;
  let timer: NodeJS.Timeout | undefined;

  const retry = () => {
    if (stopped) return;
    timer = setTimeout(connect, delay);
    delay = Math.min(delay * 2, maxDelayMs);
  };

  const connect = () => {
    const instances = findInstances(runtime, signature);
    // Roda entre as instâncias: uma pasta velha de um Hyprland morto não pode travar a fila.
    const instance = instances[attempt++ % Math.max(instances.length, 1)];
    if (!instance) return retry();
    let connected = false;
    let buffer = "";
    socket = createConnection(instance.events);
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      connected = true;
      delay = minDelayMs;
      attempt = 0;
      handlers.onConnect(instance);
    });
    socket.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handlers.onLine(line);
    });
    socket.on("error", () => {}); // o "close" vem em seguida e cuida da reconexão
    socket.on("close", () => {
      if (connected && !stopped) handlers.onDisconnect();
      retry();
    });
  };

  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.destroy();
  };
}
