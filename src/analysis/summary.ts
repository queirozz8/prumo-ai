import type { MediaSegment, Segment } from "../storage/db.js";

export interface Summary {
  trackedMs: number;
  windowMs: number;
  apps: Array<{ appClass: string; ms: number; titles: Array<{ title: string; ms: number }> }>;
  players: Array<{
    player: string;
    playingMs: number;
    pausedMs: number;
    phonkMs: number;
    tracks: Array<{ track: string; ms: number }>;
  }>;
}

// Quanto do trecho cai dentro da janela pedida.
export function overlapMs(
  segment: { startedAt: number; endedAt: number; durationMs: number },
  nowMs: number,
  windowMs: number,
): number {
  const overlap = Math.min(segment.endedAt, nowMs) - Math.max(segment.startedAt, nowMs - windowMs);
  return Math.max(0, Math.min(overlap, segment.durationMs));
}

function summarizeMedia(
  segments: MediaSegment[],
  nowMs: number,
  windowMs: number,
): Summary["players"] {
  const players = new Map<
    string,
    { playingMs: number; pausedMs: number; phonkMs: number; tracks: Map<string, number> }
  >();
  for (const segment of segments) {
    const ms = overlapMs(segment, nowMs, windowMs);
    if (ms === 0 || segment.status === "Stopped") continue;
    const entry = players.get(segment.player) ?? {
      playingMs: 0,
      pausedMs: 0,
      phonkMs: 0,
      tracks: new Map<string, number>(),
    };
    players.set(segment.player, entry);
    if (segment.status === "Paused") {
      entry.pausedMs += ms;
      continue;
    }
    entry.playingMs += ms;
    if (segment.label === "phonk") entry.phonkMs += ms;
    const track = [segment.artist, segment.title].filter(Boolean).join(" - ") || "(sem dados)";
    entry.tracks.set(track, (entry.tracks.get(track) ?? 0) + ms);
  }
  return [...players].map(([player, { tracks, ...totals }]) => ({
    player,
    ...totals,
    tracks: [...tracks].map(([track, ms]) => ({ track, ms })).sort((a, b) => b.ms - a.ms),
  }));
}

export function summarize(
  segments: Segment[],
  nowMs: number,
  windowMs: number,
  media: MediaSegment[] = [],
): Summary {
  const apps = new Map<string, { ms: number; titles: Map<string, number> }>();
  let trackedMs = 0;
  for (const segment of segments) {
    const ms = overlapMs(segment, nowMs, windowMs);
    if (ms === 0) continue;
    const app = apps.get(segment.appClass) ?? { ms: 0, titles: new Map<string, number>() };
    app.ms += ms;
    if (segment.title) app.titles.set(segment.title, (app.titles.get(segment.title) ?? 0) + ms);
    apps.set(segment.appClass, app);
    trackedMs += ms;
  }
  return {
    players: summarizeMedia(media, nowMs, windowMs),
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
  for (const player of summary.players) {
    lines.push("", `Música: ${player.player}`);
    lines.push(`  ${"tocando".padEnd(32)} ${formatDuration(player.playingMs)}`);
    lines.push(`  ${"pausado".padEnd(32)} ${formatDuration(player.pausedMs)}`);
    lines.push(`  ${"marcado como phonk".padEnd(32)} ${formatDuration(player.phonkMs)}`);
    for (const { track, ms } of player.tracks.slice(0, 5)) {
      lines.push(`      ${track.slice(0, 60).padEnd(60)} ${formatDuration(ms)}`);
    }
  }
  return lines.join("\n");
}
