import assert from "node:assert/strict";
import { test } from "node:test";
import { createScreenReader, isSensitive, looksLikeStudy } from "../src/capture/screen.js";
import { parseConfig } from "../src/config/config.js";
import type { Notifier } from "../src/notifications/notifier.js";
import { Analyzer } from "../src/scheduler/analyzer.js";
import { ActivityStore } from "../src/storage/db.js";

const MIN = 60_000;
const config = parseConfig("[capture]\nenabled = true");
const video = { appClass: "helium", title: "um vídeo - YouTube" };

function notifier(visible = true) {
  const shown: string[] = [];
  const fake: Notifier = {
    visible: async () => visible,
    show: async ({ title }) => shown.push(title),
    close: async () => {},
    listen: async () => () => {},
  };
  return { shown, fake };
}

function reader(overrides: Partial<Parameters<typeof createScreenReader>[0]> = {}) {
  const calls = { grab: 0 };
  const png = Buffer.from("imagem");
  const read = createScreenReader({
    config,
    notifier: notifier().fake,
    dataDir: "/nao-usado",
    runtime: "/nao-usado",
    isActive: () => true,
    pause: () => {},
    windows: async () => [video],
    grab: async () => {
      calls.grab++;
      return { png };
    },
    ocr: async () => "Aula 3 do curso",
    wait: async () => {},
    authorized: () => true,
    ...overrides,
  });
  return { read, calls, png };
}

test("lê a tela depois do aviso e apaga a imagem da memória", async () => {
  const { read, calls, png } = reader();
  assert.deepEqual(await read(), { text: "Aula 3 do curso", titles: [video.title] });
  assert.equal(calls.grab, 1);
  assert.ok(png.every((byte) => byte === 0));
});

test("sem aviso visível, com janela sensível ou usuário ausente não há captura", async () => {
  const cases = [
    reader({ notifier: notifier(false).fake }),
    reader({ windows: async () => [video, { appClass: "helium", title: "WhatsApp" }] }),
    reader({ isActive: () => false }),
    reader({ authorized: () => false }),
    reader({
      windows: async () => {
        throw new Error("sem Hyprland");
      },
    }),
  ];
  for (const { read, calls } of cases) {
    assert.ok("skipped" in (await read()));
    assert.equal(calls.grab, 0);
  }
  assert.ok(isSensitive([{ appClass: "Bitwarden", title: "cofre" }], config));
  assert.ok(!isSensitive([video], config));
});

test("segredo na tela descarta o texto", async () => {
  const { read } = reader({ ocr: async () => "API_KEY=abcdef1234567890" });
  const result = await read();
  assert.ok("skipped" in result && result.skipped.includes("segredo"));
});

test("tela de estudo segura o alerta; uma palavra só não basta", async () => {
  assert.ok(looksLikeStudy("Aula 3 do CURSO", config.capture.studyKeywords));
  assert.ok(!looksLikeStudy("melhores momentos da aula", config.capture.studyKeywords));

  const now = 100 * MIN;
  for (const [text, alerts] of [
    ["Aula 3 do curso", 0],
    ["gameplay engraçado", 1],
  ] as const) {
    const store = new ActivityStore(":memory:");
    const id = store.open({ appClass: "helium", title: "YouTube" }, now - 9 * MIN);
    store.update(id, now, 9 * MIN);
    const { shown, fake } = notifier();
    await new Analyzer({
      config,
      store,
      notifier: fake,
      state: () => "active",
      guard: async () => ({ ok: true }),
      screen: async () => ({ text, titles: [] }),
    }).run(now);
    assert.equal(shown.length, alerts, text);
    store.close();
  }
});
