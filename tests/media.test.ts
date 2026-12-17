import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { summarize } from "../src/analysis/summary.js";
import { classify } from "../src/collectors/media/classify.js";
import { startMedia } from "../src/collectors/media/collector.js";
import { MediaTracker, SEP } from "../src/collectors/media/tracker.js";
import { parseConfig } from "../src/config/config.js";
import { ActivityStore } from "../src/storage/db.js";

const line = (title: string, artist = "", album = "", genre = "") =>
  [title, artist, album, genre].join(SEP);
const track = (title: string, artist = "", album = "", genre = "") => ({
  title,
  artist,
  album,
  genre,
});

function setup(toml = "") {
  const state = { ms: 1_000_000 };
  const clock = { wall: () => state.ms, mono: () => state.ms };
  const store = new ActivityStore(":memory:");
  const tracker = new MediaTracker("spotify", store.media, parseConfig(toml), clock);
  const advance = (ms: number) => {
    state.ms += ms;
  };
  return { state, store, tracker, advance };
}

test("só há phonk com evidência; o resto fica unknown", () => {
  const config = parseConfig(
    '[media.classification]\nphonk_artists = ["Kordhell"]\nphonk_tracks = ["Sahara"]',
  );
  assert.deepEqual(classify(track("Murder In My Mind", "kordhell"), config), {
    label: "phonk",
    confidence: "high",
  });
  assert.equal(classify(track("x", "Alguém, Kordhell"), config).label, "phonk");
  assert.equal(classify(track("sahara"), config).label, "phonk");
  assert.equal(classify(track("Brazilian Phonk 2"), config).confidence, "medium");
  assert.equal(classify(track("x", "y", "z", "Phonk"), config).confidence, "high");
  assert.equal(classify(track("Clair de Lune", "Debussy"), config).label, "unknown");
  assert.equal(classify(null, config).label, "unknown");
});

test("separa Playing, Paused e Stopped e conta cada faixa", () => {
  const { state, store, tracker, advance } = setup();
  tracker.setTrack(line("Um, dois | três", "Artista A"));
  tracker.setStatus("Playing");
  advance(60_000);
  tracker.setStatus("Paused");
  advance(30_000);
  tracker.setStatus("Playing");
  tracker.setTrack(line("MONTAGEM PHONK", "Artista B"));
  advance(20_000);
  tracker.setStatus("Stopped");
  advance(10_000);
  tracker.setStatus(""); // player fechado
  advance(500_000);
  tracker.beat();
  const [player] = summarize([], state.ms, 3_600_000, store.mediaSince(0)).players;
  assert.equal(player?.playingMs, 80_000);
  assert.equal(player?.pausedMs, 30_000);
  assert.equal(player?.phonkMs, 20_000);
  assert.deepEqual(player?.tracks, [
    { track: "Artista A - Um, dois | três", ms: 60_000 },
    { track: "Artista B - MONTAGEM PHONK", ms: 20_000 },
  ]);
  assert.equal(
    store.mediaSince(0).reduce((sum, s) => sum + s.durationMs, 0),
    120_000,
  );
});

test("tocando sem metadados vira unknown", () => {
  const { store, tracker, advance } = setup();
  tracker.setStatus("Playing");
  tracker.setTrack("");
  advance(1000);
  tracker.end();
  assert.deepEqual(
    store.mediaSince(0).map((s) => [s.status, s.title, s.label]),
    [["Playing", null, "unknown"]],
  );
});

test("títulos desligados ou bloqueados não são gravados, mas o rótulo fica", () => {
  for (const [toml, title] of [
    ["[storage]\nstore_media_titles = false", "phonk qualquer"],
    ["", "phonk do banco"],
  ] as const) {
    const { store, tracker, advance } = setup(toml);
    tracker.setTrack(line(title, "Alguém"));
    tracker.setStatus("Playing");
    advance(1000);
    tracker.end();
    assert.deepEqual(
      store.mediaSince(0).map((s) => [s.title, s.artist, s.label]),
      [[null, null, "phonk"]],
    );
  }
});

test("segue o playerctl e encerra os processos ao parar", async () => {
  const dir = mkdtempSync(join(tmpdir(), "focus-media-"));
  const fake = join(dir, "playerctl");
  writeFileSync(
    fake,
    `#!/bin/sh\ncase "$*" in\n  *status*) echo Playing ;;\n  *) printf 'Faixa\\037Artista\\037\\037\\n' ;;\nesac\nexec sleep 30\n`,
  );
  chmodSync(fake, 0o700);
  const store = new ActivityStore(":memory:");
  const media = startMedia(parseConfig(""), store.media, () => {}, fake);
  try {
    const playing = () => store.mediaSince(0).find((s) => s.title === "Faixa");
    for (let i = 0; i < 200 && !playing(); i++) await sleep(10);
    assert.equal(playing()?.status, "Playing");
  } finally {
    media.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sem playerctl, avisa uma vez e segue", async () => {
  const messages: string[] = [];
  const store = new ActivityStore(":memory:");
  const media = startMedia(parseConfig(""), store.media, (m) => messages.push(m), "/nao/existe");
  await sleep(100);
  media.stop();
  assert.equal(messages.length, 1);
});
