import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

export interface Notification {
  title: string;
  body: string;
  actions?: Array<[key: string, label: string]>;
  replaces?: number;
  timeoutMs?: number;
  // Fica na tela até ser clicada, com som.
  critical?: boolean;
}

export type NotificationEvent =
  { id: number; action: string } | { id: number; closed: number } | { lost: true };

export interface Notifier {
  // Falso quando o aviso não apareceria (não perturbe) ou não dá para saber.
  visible(): Promise<boolean>;
  show(notification: Notification): Promise<number>;
  close(id: number): Promise<void>;
  listen(handler: (event: NotificationEvent) => void): Promise<() => void>;
}

const run = promisify(execFile);
const SOUND = "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga";
const TARGET = [
  "--session",
  "--dest",
  "org.freedesktop.Notifications",
  "--object-path",
  "/org/freedesktop/Notifications",
];

// Texto no formato GVariant que o gdbus espera.
const quote = (text: string): string =>
  `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'`;
const escapeMarkup = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function parseSignal(line: string): NotificationEvent | null {
  const action = /\.ActionInvoked \(uint32 (\d+), '([^']*)'\)/.exec(line);
  if (action) return { id: Number(action[1]), action: action[2] ?? "" };
  const closed = /\.NotificationClosed \(uint32 (\d+), uint32 (\d+)\)/.exec(line);
  return closed ? { id: Number(closed[1]), closed: Number(closed[2]) } : null;
}

// gdbus, e não notify-send: já vem com o GLib e permite ler o clique nos botões.
export const desktopNotifier: Notifier = {
  async visible() {
    try {
      for (const flag of ["--get-dnd", "--get-inhibited"]) {
        const { stdout } = await run("swaync-client", [flag], { timeout: 2000 });
        if (stdout.trim() !== "false") return false;
      }
      return true;
    } catch {
      return false;
    }
  },

  async show({ title, body, actions = [], replaces = 0, timeoutMs = 8000, critical = false }) {
    const list = actions.flat().map(quote).join(", ");
    const { stdout } = await run(
      "gdbus",
      [
        "call",
        ...TARGET,
        "--method",
        "org.freedesktop.Notifications.Notify",
        quote("Focus Supervisor"),
        String(replaces),
        quote(""),
        quote(title),
        quote(escapeMarkup(body)),
        `@as [${list}]`,
        critical ? "{'urgency': <byte 0x02>}" : "@a{sv} {}",
        String(critical ? 0 : timeoutMs),
      ],
      { timeout: 3000 },
    );
    const id = Number(/uint32 (\d+)/.exec(stdout)?.[1]);
    if (!id) throw new Error("o servidor de notificações não respondeu");
    // Sem som o alerta ainda vale: falha do player é ignorada.
    if (critical) execFile("pw-play", [SOUND], { timeout: 10_000 }, () => {});
    return id;
  },

  async close(id) {
    await run(
      "gdbus",
      [
        "call",
        ...TARGET,
        "--method",
        "org.freedesktop.Notifications.CloseNotification",
        String(id),
      ],
      { timeout: 3000 },
    );
  },

  listen(handler) {
    const child = spawn("gdbus", ["monitor", ...TARGET], { stdio: ["ignore", "pipe", "ignore"] });
    let stopped = false;
    const stop = () => {
      stopped = true;
      child.kill();
    };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        stop();
        reject(new Error("o monitor de notificações não respondeu"));
      }, 3000);
      createInterface({ input: child.stdout }).on("line", (line) => {
        // Só depois de "is owned by" o monitor está mesmo escutando.
        if (line.includes("is owned by")) {
          clearTimeout(timeout);
          resolve(stop);
        }
        const event = parseSignal(line);
        if (event && !stopped) handler(event);
      });
      child.on("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.on("close", () => {
        clearTimeout(timeout);
        reject(new Error("o monitor de notificações encerrou"));
        if (!stopped) handler({ lost: true });
      });
    });
  },
};
