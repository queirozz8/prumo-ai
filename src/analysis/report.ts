import type { Config } from "../config/config.js";
import type { SessionState } from "../session/session.js";
import type { AnalysisRun, MediaSegment, Period, Segment } from "../storage/db.js";
import { assess } from "./assess.js";
import { CATEGORY_NAMES, type Category } from "./categories.js";
import { formatDuration, overlapMs } from "./summary.js";

const STATE_NAMES: Record<Exclude<SessionState, "active">, string> = {
  idle: "ocioso",
  locked: "tela bloqueada",
  suspended: "suspenso",
  paused_by_user: "pausado por você",
};

export function formatReport(
  data: { segments: Segment[]; media: MediaSegment[]; periods: Period[]; runs: AnalysisRun[] },
  fromMs: number,
  nowMs: number,
  config: Config,
): string {
  const windowMs = nowMs - fromMs;
  const day = assess(data.segments, data.media, nowMs, windowMs, config);
  const since = new Date(fromMs).toLocaleString("pt-BR", { dateStyle: "short" });
  const lines = [`Relatório de ${since}`, "", `Uso registrado: ${formatDuration(day.trackedMs)}`];

  const categories = Object.entries(day.categoriesMs).sort(([, a], [, b]) => b - a);
  for (const [category, ms] of categories) {
    lines.push(`  ${CATEGORY_NAMES[category as Category].padEnd(32)} ${formatDuration(ms)}`);
  }
  lines.push("", "Onde mais ficou:");
  for (const { name, ms } of day.subjects.slice(0, 8)) {
    lines.push(`  ${name.padEnd(32)} ${formatDuration(ms)}`);
  }
  if (day.media.playingMs > 0) {
    lines.push("", `Música: ${formatDuration(day.media.playingMs)}`);
    lines.push(`  ${"marcada como phonk".padEnd(32)} ${formatDuration(day.media.phonkMs)}`);
  }

  const states = new Map<keyof typeof STATE_NAMES, number>();
  for (const period of data.periods) {
    const ms = overlapMs(period, nowMs, windowMs);
    if (period.state !== "active" && ms > 0) {
      states.set(period.state, (states.get(period.state) ?? 0) + ms);
    }
  }
  if (states.size > 0) {
    lines.push("", "Fora de uso:");
    for (const [state, ms] of states) {
      lines.push(`  ${STATE_NAMES[state].padEnd(32)} ${formatDuration(ms)}`);
    }
  }

  const runs = data.runs.filter((run) => run.startedAt >= fromMs);
  const count = (status: string) => runs.filter((run) => run.status.startsWith(status)).length;
  lines.push(
    "",
    `Análises: ${count("completed")} feitas, ${count("skipped")} puladas, ${runs.filter((run) => run.alerted).length} com alerta`,
  );
  return lines.join("\n");
}
