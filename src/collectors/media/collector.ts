import type { Config } from "../../config/config.js";
import type { SegmentStore } from "../timeline.js";
import { follow } from "./follow.js";
import { METADATA_FORMAT, type MediaIdentity, MediaTracker } from "./tracker.js";

export interface MediaCollector {
  beat(): void;
  setActive(active: boolean): void;
  stop(): void;
}

export function startMedia(
  config: Config,
  store: SegmentStore<MediaIdentity>,
  log: (message: string) => void,
  command = "playerctl",
): MediaCollector {
  const trackers: MediaTracker[] = [];
  const stops: Array<() => void> = [];
  let warned = false;
  const onMissing = () => {
    if (!warned) log("playerctl não encontrado; detecção de música desligada");
    warned = true;
  };

  for (const player of config.media.enabled ? config.media.players : []) {
    const tracker = new MediaTracker(player, store, config);
    trackers.push(tracker);
    const watch = (args: string[], onLine: (line: string) => void) =>
      follow({
        command,
        args: [`--player=${player}`, "--follow", ...args],
        onLine,
        onExit: () => tracker.end(),
        onMissing,
      });
    stops.push(
      watch(["status"], (line) => tracker.setStatus(line)),
      watch(["metadata", "--format", METADATA_FORMAT], (line) => tracker.setTrack(line)),
    );
  }

  return {
    beat: () => {
      for (const tracker of trackers) tracker.beat();
    },
    setActive: (active) => {
      for (const tracker of trackers) tracker.setActive(active);
    },
    stop: () => {
      for (const stop of stops) stop();
      for (const tracker of trackers) tracker.end();
    },
  };
}
