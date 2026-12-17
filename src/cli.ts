import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";
import { assess, distractionAlert, formatAssessment } from "./analysis/assess.js";
import { formatReport } from "./analysis/report.js";
import { formatSummary, summarize } from "./analysis/summary.js";
import { grabFrame, tokenPath } from "./capture/frame.js";
import { createScreenReader } from "./capture/screen.js";
import { dataDir, loadConfig, runtimeDir } from "./config/config.js";
import { systemEffects } from "./consequences/effects.js";
import { type Command, controlPath, send } from "./control.js";
import { desktopNotifier } from "./notifications/notifier.js";
import { warnBeforeCapture } from "./privacy/capture-warning.js";
import { ActivityStore } from "./storage/db.js";

const USAGE =
  "Uso: cli.js summary [--minutes 10] | analyze [--minutes 10] | report | status [--json] | pause | resume | toggle | stop | clear | players | test-warning | test-alert | test-grayscale | test-penalty | authorize-capture | test-capture";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { minutes: { type: "string" }, json: { type: "boolean", default: false } },
});
const [command] = positionals.filter((arg) => arg !== "--");

const ask = (what: Command) => send(controlPath(runtimeDir()), what).catch(() => "parado");

function minutesOr(fallback: number): number {
  const minutes = Number(values.minutes ?? fallback);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    console.error("--minutes precisa ser um número maior que zero");
    process.exit(1);
  }
  return minutes;
}

if (command === "summary" || command === "analyze") {
  const config = loadConfig();
  const windowMs =
    minutesOr(command === "summary" ? 10 : config.general.intervalSeconds / 60) * 60_000;
  const store = ActivityStore.openDefault(dataDir());
  const now = Date.now();
  const from = now - windowMs;
  const segments = store.since(from);
  const media = store.mediaSince(from);
  console.log(
    command === "summary"
      ? formatSummary(summarize(segments, now, windowMs, media))
      : formatAssessment(assess(segments, media, now, windowMs, config)),
  );
  store.close();
} else if (command === "report") {
  const config = loadConfig();
  const store = ActivityStore.openDefault(dataDir());
  const from = new Date().setHours(0, 0, 0, 0);
  const data = {
    segments: store.since(from),
    media: store.mediaSince(from),
    periods: store.periodsSince(from),
    runs: store.runsSince(from),
  };
  console.log(formatReport(data, from, Date.now(), config));
  store.close();
} else if (command === "players") {
  const { media } = loadConfig();
  const names = await promisify(execFile)("playerctl", ["--list-all"]).then(
    ({ stdout }) => stdout.split("\n").filter(Boolean),
    () => [],
  );
  if (names.length === 0) console.log("Nenhum player aberto.");
  for (const name of names) {
    const watched = media.enabled && media.players.includes(name.split(".")[0] ?? name);
    console.log(`${name}  ${watched ? "(acompanhado)" : "(ignorado)"}`);
  }
} else if (command === "status" && values.json) {
  // Formato de módulo "custom" do Waybar.
  const state = await ask("status");
  console.log(
    JSON.stringify({
      text: state === "parado" ? "FS ○" : state === "pausado" ? "FS ⏸" : "FS ●",
      tooltip: `Prumo AI: ${state}`,
      class: state.split(" ")[0],
    }),
  );
} else if (
  command === "status" ||
  command === "stop" ||
  command === "pause" ||
  command === "resume"
) {
  console.log(await ask(command));
} else if (command === "toggle") {
  console.log(await ask((await ask("status")) === "pausado" ? "resume" : "pause"));
} else if (command === "authorize-capture") {
  console.log(
    "Na janela que abrir, escolha o monitor e marque 'Remember this choice for future requests'.",
  );
  const result = await grabFrame(tokenPath(dataDir()), true);
  console.log("error" in result ? `Não autorizado: ${result.error}` : "Captura autorizada.");
} else if (command === "test-capture") {
  // Faz o caminho inteiro e mostra só contagens: o texto da tela não é impresso.
  const config = loadConfig();
  const read = createScreenReader({
    config,
    notifier: desktopNotifier,
    dataDir: dataDir(),
    runtime: runtimeDir(),
    signature: process.env.HYPRLAND_INSTANCE_SIGNATURE,
    isActive: () => true,
    pause: () => void ask("pause"),
  });
  const started = Date.now();
  const result = await read();
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(
    "text" in result
      ? `Tela lida em ${seconds} s: ${result.text.split(/\s+/).filter(Boolean).length} palavras (nada salvo).`
      : `Não li a tela: ${result.skipped}`,
  );
} else if (command === "test-alert") {
  const alert = distractionAlert(600_000, ["isto é um teste, ninguém te pegou"]);
  await desktopNotifier.show({ ...alert, critical: true });
  console.log("Alerta de teste enviado. Clique nele para fechar.");
} else if (command === "test-grayscale" || command === "test-penalty") {
  const effects = systemEffects(process.env.HYPRLAND_INSTANCE_SIGNATURE);
  if (command === "test-grayscale") {
    await effects.grayscale(true);
    console.log("Tela em preto e branco por 3 segundos.");
    await new Promise((done) => setTimeout(done, 3000));
    await effects.grayscale(false);
    console.log("Cor de volta.");
  } else {
    console.log("Castigo de 10 segundos em 3 segundos: tela cheia e teclado sem efeito.");
    await new Promise((done) => setTimeout(done, 3000));
    await effects.penalty(10);
  }
} else if (command === "test-warning") {
  // Só o aviso, sem captura.
  const { general } = loadConfig();
  const result = await warnBeforeCapture(
    desktopNotifier,
    general.preCaptureWarningSeconds,
    "Teste do Prumo AI: nenhuma captura será feita.",
    undefined,
    general.allowPause,
  );
  if (result === "paused") await ask("pause");
  const names = {
    proceed: "ninguém cancelou",
    cancelled: "cancelado por você",
    paused: "monitoramento pausado por você",
    unavailable: "o aviso não pôde ser exibido (captura seria bloqueada)",
  };
  console.log(`Resultado: ${names[result]}`);
} else if (command === "clear") {
  const running = await send(controlPath(runtimeDir()), "status").then(
    () => true,
    () => false,
  );
  if (running) {
    console.error("Encerre o coletor antes de apagar o histórico.");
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
