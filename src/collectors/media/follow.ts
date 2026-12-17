import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface FollowOptions {
  command: string;
  args: string[];
  onLine: (line: string) => void;
  onExit: () => void;
  onMissing: () => void;
  minDelayMs?: number;
}

const MAX_DELAY_MS = 60_000;

// Mantém um único processo "--follow" vivo: ele bloqueia e só fala quando algo muda.
export function follow(options: FollowOptions): () => void {
  const { command, args, onLine, onExit, onMissing, minDelayMs = 1000 } = options;
  let stopped = false;
  let delay = minDelayMs;
  let timer: NodeJS.Timeout | undefined;
  let kill = () => {};

  const run = () => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    kill = () => child.kill();
    createInterface({ input: child.stdout }).on("line", (line) => {
      delay = minDelayMs;
      if (!stopped) onLine(line);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") return;
      stopped = true;
      onMissing();
    });
    child.on("close", () => {
      if (stopped) return;
      onExit();
      timer = setTimeout(run, delay);
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    });
  };

  run();
  return () => {
    stopped = true;
    clearTimeout(timer);
    kill();
  };
}
