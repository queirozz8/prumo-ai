import { unlinkSync } from "node:fs";
import { createConnection, createServer, type Server } from "node:net";
import { join } from "node:path";

export const controlPath = (runtime: string): string => join(runtime, "focus-supervisor.sock");

export type Command = "status" | "stop" | "pause" | "resume";

export function send(path: string, command: Command): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    let response = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.end(`${command}\n`));
    socket.on("data", (chunk) => {
      response += chunk;
    });
    socket.on("error", reject);
    socket.on("close", () => resolve(response.trim()));
  });
}

// O socket também é a trava de instância única: dois coletores contariam o tempo em dobro.
export async function serve(path: string, handle: (command: string) => string): Promise<Server> {
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    let command = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      command += chunk;
    });
    socket.on("end", () => socket.end(handle(command.trim())));
    socket.on("error", () => {});
  });
  const start = () =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(path, () => {
        server.off("error", reject);
        resolve();
      });
    });
  try {
    await start();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    const alive = await send(path, "status").then(
      () => true,
      () => false,
    );
    if (alive) throw new Error("O Focus Supervisor já está rodando");
    unlinkSync(path); // sobra de um processo que morreu
    await start();
  }
  return server;
}
