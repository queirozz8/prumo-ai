import { parseArgs } from "node:util";
import { formatSummary, summarize } from "./analysis/summary.js";
import { dataDir, runtimeDir } from "./config/config.js";
import { controlPath, send } from "./control.js";
import { ActivityStore } from "./storage/db.js";

const USAGE = "Uso: cli.js summary [--minutes 10] | status | stop | clear";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { minutes: { type: "string", default: "10" } },
});
const [command] = positionals.filter((arg) => arg !== "--");

if (command === "summary") {
  const minutes = Number(values.minutes);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    console.error("--minutes precisa ser um número maior que zero");
    process.exit(1);
  }
  const store = ActivityStore.openDefault(dataDir());
  const now = Date.now();
  const windowMs = minutes * 60_000;
  console.log(formatSummary(summarize(store.since(now - windowMs), now, windowMs)));
  store.close();
} else if (command === "status" || command === "stop") {
  console.log(await send(controlPath(runtimeDir()), command).catch(() => "parado"));
} else if (command === "clear") {
  const running = await send(controlPath(runtimeDir()), "status").then(
    () => true,
    () => false,
  );
  if (running) {
    console.error("Pare o monitoramento antes (pnpm parar).");
    process.exit(1);
  }
  const store = ActivityStore.openDefault(dataDir());
  store.clear();
  store.close();
  console.log("Histórico apagado.");
} else {
  console.error(USAGE);
  process.exitCode = 1;
}
