import type { Config } from "../../config/config.js";
import { type Clock, type SegmentStore, systemClock, Timeline } from "../timeline.js";
import { type Classification, classify, type Track } from "./classify.js";

export type PlaybackStatus = "Playing" | "Paused" | "Stopped";

export interface MediaIdentity extends Classification {
  player: string;
  status: PlaybackStatus;
  title: string | null;
  artist: string | null;
  genre: string | null;
}

// Separador que não aparece em título de música.
export const SEP = "\u001f";
export const METADATA_FORMAT = ["{{title}}", "{{artist}}", "{{album}}", "{{xesam:genre}}"].join(
  SEP,
);

const isStatus = (line: string): line is PlaybackStatus =>
  line === "Playing" || line === "Paused" || line === "Stopped";

export function parseTrack(line: string): Track | null {
  const [title = "", artist = "", album = "", genre = "", ...extra] = line.split(SEP);
  if (extra.length > 0 || !(title || artist)) return null;
  return { title, artist, album, genre };
}

// Um player: o estado vem de um seguidor do playerctl e a faixa de outro.
export class MediaTracker {
  private readonly timeline: Timeline<MediaIdentity>;
  private status: PlaybackStatus | undefined;
  private track: Track | null = null;
  private active = true;

  constructor(
    private readonly player: string,
    store: SegmentStore<MediaIdentity>,
    private readonly config: Config,
    clock: Clock = systemClock,
  ) {
    this.timeline = new Timeline(store, (a, b) => JSON.stringify(a) === JSON.stringify(b), clock);
  }

  setStatus(line: string): void {
    this.status = isStatus(line) ? line : undefined; // linha vazia: o player fechou
    this.apply();
  }

  setTrack(line: string): void {
    this.track = parseTrack(line);
    this.apply();
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.apply();
  }

  beat(): void {
    this.timeline.beat();
  }

  end(): void {
    this.status = undefined;
    this.track = null;
    this.timeline.end();
  }

  private apply(): void {
    this.timeline.beat();
    if (!this.status || !this.active) {
      this.timeline.end();
      return;
    }
    const { track, config } = this;
    const words = config.privacy.blockedTitleKeywords.map((word) => word.toLowerCase());
    const text = track ? `${track.title} ${track.artist} ${track.album}`.toLowerCase() : "";
    const keep = config.storage.storeMediaTitles && !words.some((word) => text.includes(word));
    this.timeline.switchTo({
      player: this.player,
      status: this.status,
      title: (keep && track?.title) || null,
      artist: (keep && track?.artist) || null,
      genre: (keep && track?.genre) || null,
      ...classify(track, config),
    });
  }
}
