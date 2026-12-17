import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Identity } from "../collectors/hyprland/tracker.js";
import type { MediaIdentity, PlaybackStatus } from "../collectors/media/tracker.js";
import type { SegmentStore } from "../collectors/timeline.js";
import type { SessionState } from "../session/session.js";

export interface Segment {
  appClass: string;
  title: string | null;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface MediaSegment {
  player: string;
  status: PlaybackStatus;
  title: string | null;
  artist: string | null;
  label: MediaIdentity["label"];
  confidence: MediaIdentity["confidence"];
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export interface Period {
  state: SessionState;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export type RunStatus =
  "completed" | "skipped_idle" | "skipped_paused" | "skipped_busy" | "cancelled" | "failed";

export interface AnalysisRun {
  startedAt: number;
  endedAt: number;
  status: RunStatus;
  reason?: string | null;
  summary?: string | null;
  llmUsed?: boolean;
  alerted?: boolean;
}

const TABLES = ["activity_segments", "media_segments", "session_periods", "analysis_runs"];

export class ActivityStore implements SegmentStore<Identity> {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 2000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS activity_segments (
        id INTEGER PRIMARY KEY,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        app_class TEXT NOT NULL,
        window_title TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS activity_ended ON activity_segments (ended_at);
      CREATE TABLE IF NOT EXISTS media_segments (
        id INTEGER PRIMARY KEY,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        player TEXT NOT NULL,
        playback_status TEXT NOT NULL,
        title TEXT,
        artist TEXT,
        genre TEXT,
        user_label TEXT NOT NULL,
        confidence TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS media_ended ON media_segments (ended_at);
      CREATE TABLE IF NOT EXISTS session_periods (
        id INTEGER PRIMARY KEY,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        state TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS analysis_runs (
        id INTEGER PRIMARY KEY,
        started_at INTEGER NOT NULL,
        ended_at INTEGER NOT NULL,
        status TEXT NOT NULL,
        reason TEXT,
        summary TEXT,
        llm_used INTEGER NOT NULL DEFAULT 0,
        alerted INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  static openDefault(dir: string): ActivityStore {
    process.umask(0o077); // os arquivos -wal e -shm do SQLite também ficam privados
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const path = join(dir, "activity.db");
    const store = new ActivityStore(path);
    chmodSync(path, 0o600);
    return store;
  }

  open(identity: Identity, wallMs: number): number {
    const result = this.db
      .prepare(
        "INSERT INTO activity_segments (started_at, ended_at, app_class, window_title) VALUES (?, ?, ?, ?)",
      )
      .run(wallMs, wallMs, identity.appClass, identity.title);
    return Number(result.lastInsertRowid);
  }

  update(id: number, endedWallMs: number, durationMs: number): void {
    this.db
      .prepare("UPDATE activity_segments SET ended_at = ?, duration_ms = ? WHERE id = ?")
      .run(endedWallMs, durationMs, id);
  }

  since(wallMs: number): Segment[] {
    return this.db
      .prepare(
        `SELECT app_class AS appClass, window_title AS title, started_at AS startedAt,
                ended_at AS endedAt, duration_ms AS durationMs
         FROM activity_segments WHERE ended_at > ? ORDER BY started_at, id`,
      )
      .all(wallMs) as unknown as Segment[];
  }

  readonly media: SegmentStore<MediaIdentity> = {
    open: (value, wallMs) => {
      const result = this.db
        .prepare(
          `INSERT INTO media_segments (started_at, ended_at, player, playback_status,
             title, artist, genre, user_label, confidence)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          wallMs,
          wallMs,
          value.player,
          value.status,
          value.title,
          value.artist,
          value.genre,
          value.label,
          value.confidence,
        );
      return Number(result.lastInsertRowid);
    },
    update: (id, endedWallMs, durationMs) => {
      this.db
        .prepare("UPDATE media_segments SET ended_at = ?, duration_ms = ? WHERE id = ?")
        .run(endedWallMs, durationMs, id);
    },
  };

  mediaSince(wallMs: number): MediaSegment[] {
    return this.db
      .prepare(
        `SELECT player, playback_status AS status, title, artist, user_label AS label, confidence,
                started_at AS startedAt, ended_at AS endedAt, duration_ms AS durationMs
         FROM media_segments WHERE ended_at > ? ORDER BY started_at, id`,
      )
      .all(wallMs) as unknown as MediaSegment[];
  }

  readonly periods: SegmentStore<SessionState> = {
    open: (state, wallMs) => {
      const result = this.db
        .prepare("INSERT INTO session_periods (started_at, ended_at, state) VALUES (?, ?, ?)")
        .run(wallMs, wallMs, state);
      return Number(result.lastInsertRowid);
    },
    update: (id, endedWallMs, durationMs) => {
      this.db
        .prepare("UPDATE session_periods SET ended_at = ?, duration_ms = ? WHERE id = ?")
        .run(endedWallMs, durationMs, id);
    },
  };

  periodsSince(wallMs: number): Period[] {
    return this.db
      .prepare(
        `SELECT state, started_at AS startedAt, ended_at AS endedAt, duration_ms AS durationMs
         FROM session_periods WHERE ended_at > ? ORDER BY started_at, id`,
      )
      .all(wallMs) as unknown as Period[];
  }

  addRun(run: AnalysisRun): void {
    this.db
      .prepare(
        `INSERT INTO analysis_runs (started_at, ended_at, status, reason, summary, llm_used, alerted)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.startedAt,
        run.endedAt,
        run.status,
        run.reason ?? null,
        run.summary ?? null,
        run.llmUsed ? 1 : 0,
        run.alerted ? 1 : 0,
      );
  }

  runsSince(wallMs: number): AnalysisRun[] {
    return this.db
      .prepare(
        `SELECT started_at AS startedAt, ended_at AS endedAt, status, reason, summary,
                llm_used AS llmUsed, alerted
         FROM analysis_runs WHERE started_at >= ? ORDER BY id`,
      )
      .all(wallMs) as unknown as AnalysisRun[];
  }

  purge(olderThanWallMs: number): void {
    for (const table of TABLES) {
      this.db.prepare(`DELETE FROM ${table} WHERE ended_at < ?`).run(olderThanWallMs);
    }
  }

  clear(): void {
    this.db.exec(`
      ${TABLES.map((table) => `DELETE FROM ${table};`).join("\n")}
      VACUUM;
      PRAGMA wal_checkpoint(TRUNCATE);
    `);
  }

  close(): void {
    this.db.close();
  }
}
