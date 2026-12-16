import type { Segment } from "../storage/db.js";

export interface Summary {
  trackedMs: number;
  windowMs: number;
  apps: Array<{ appClass: string; ms: number; titles: Array<{ title: string; ms: number }> }>;
}

export function summarize(segments: Segment[], nowMs: number, windowMs: number): Summary {
  const from = nowMs - windowMs;
  const apps = new Map<string, { ms: number; titles: Map<string, number> }>();
  let trackedMs = 0;
  for (const segment of segments) {
    const overlap = Math.min(segment.endedAt, nowMs) - Math.max(segment.startedAt, from);
    const ms = Math.max(0, Math.min(overlap, segment.durationMs));
    if (ms === 0) continue;
    const app = apps.get(segment.appClass) ?? { ms: 0, titles: new Map<string, number>() };
    app.ms += ms;
    if (segment.title) app.titles.set(segment.title, (app.titles.get(segment.title) ?? 0) + ms);
    apps.set(segment.appClass, app);
    trackedMs += ms;
  }
  return {
    trackedMs,
    windowMs,
    apps: [...apps]
      .map(([appClass, app]) => ({
        appClass,
        ms: app.ms,
        titles: [...app.titles].map(([title, ms]) => ({ title, ms })).sort((a, b) => b.ms - a.ms),
      }))
      .sort((a, b) => b.ms - a.ms),
  };
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${String(seconds % 60).padStart(2, "0")} s` : `${seconds} s`;
}

export function formatSummary(summary: Summary): string {
  const lines = [`Últimos ${Math.round(summary.windowMs / 60_000)} minutos`, ""];
  for (const app of summary.apps) {
    lines.push(`  ${app.appClass.padEnd(32)} ${formatDuration(app.ms)}`);
    for (const { title, ms } of app.titles.slice(0, 5)) {
      lines.push(`      ${title.slice(0, 60).padEnd(60)} ${formatDuration(ms)}`);
    }
  }
  const missing = Math.max(0, summary.windowMs - summary.trackedMs);
  lines.push("", `  ${"sem dados".padEnd(32)} ${formatDuration(missing)}`);
  return lines.join("\n");
}
