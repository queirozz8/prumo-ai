import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Identity, SegmentStore } from "../collectors/hyprland/tracker.js";

export interface Segment {
  appClass: string;
  title: string | null;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export class ActivityStore implements SegmentStore {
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

  purge(olderThanWallMs: number): void {
    this.db.prepare("DELETE FROM activity_segments WHERE ended_at < ?").run(olderThanWallMs);
  }

  clear(): void {
    this.db.exec("DELETE FROM activity_segments; VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
  }

  close(): void {
    this.db.close();
  }
}
