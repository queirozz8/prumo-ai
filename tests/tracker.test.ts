import assert from "node:assert/strict";
import { test } from "node:test";
import { summarize } from "../src/analysis/summary.js";
import { parseEvent } from "../src/collectors/hyprland/parse.js";
import { siteLabel } from "../src/collectors/hyprland/sites.js";
import { HIDDEN, identify, Tracker } from "../src/collectors/hyprland/tracker.js";
import { ConfigError, parseConfig } from "../src/config/config.js";
import { ActivityStore } from "../src/storage/db.js";

function fakeClock() {
  const state = { wall: 1_000_000, mono: 0 };
  return {
    wall: () => state.wall,
    mono: () => state.mono,
    advance(ms: number) {
      state.wall += ms;
      state.mono += ms;
    },
    suspend(ms: number) {
      state.wall += ms;
    },
  };
}

function setup(toml = "") {
  const clock = fakeClock();
  const store = new ActivityStore(":memory:");
  const tracker = new Tracker(store, parseConfig(toml), clock);
  const emit = (line: string) => {
    const event = parseEvent(line);
    if (event) tracker.handle(event);
  };
  const focus = (address: string, appClass: string, title = "") => {
    emit(`activewindow>>${appClass},${title}`);
    emit(`activewindowv2>>${address}`);
  };
  return { clock, store, tracker, emit, focus };
}

test("título com vírgulas e '>>' chega inteiro", () => {
  assert.deepEqual(parseEvent("windowtitlev2>>abc,a, b >> c"), {
    type: "windowtitlev2",
    address: "abc",
    title: "a, b >> c",
  });
  assert.equal(parseEvent("lixo sem separador"), null);
});

test("mede a duração de cada aplicativo, inclusive voltando ao anterior", () => {
  const { clock, store, tracker, focus } = setup();
  focus("1", "zed");
  clock.advance(180_000);
  focus("2", "firefox");
  clock.advance(60_000);
  focus("1", "zed");
  clock.advance(120_000);
  tracker.end();
  const summary = summarize(store.since(0), clock.wall(), 600_000);
  assert.deepEqual(
    summary.apps.map((app) => [app.appClass, app.ms]),
    [
      ["zed", 300_000],
      ["firefox", 60_000],
    ],
  );
});

test("o resumo corta o que ficou fora da janela de tempo", () => {
  const { clock, store, tracker, focus } = setup();
  focus("1", "zed");
  clock.advance(900_000);
  tracker.beat();
  assert.equal(summarize(store.since(0), clock.wall(), 600_000).trackedMs, 600_000);
});

test("fechar a janela ativa ou ficar sem janela encerra o segmento", () => {
  const { clock, store, emit, focus } = setup();
  focus("1", "zed");
  clock.advance(5000);
  emit("closewindow>>1");
  clock.advance(60_000);
  focus("2", "kitty");
  clock.advance(1000);
  emit("activewindow>>,");
  emit("activewindowv2>>");
  clock.advance(60_000);
  assert.deepEqual(
    store.since(0).map((s) => s.durationMs),
    [5000, 1000],
  );
});

test("por padrão nenhum título é gravado e spinner não fragmenta o segmento", () => {
  const { clock, store, emit, focus } = setup();
  focus("1", "kitty", "⠋ projeto secreto");
  clock.advance(1000);
  emit("windowtitlev2>>1,⠙ outra coisa");
  assert.equal(store.since(0).length, 1);
  assert.equal(store.since(0)[0]?.title, null);
});

test("com títulos ligados, troca de aba abre segmento; spinner não", () => {
  const { clock, store, emit, focus } = setup("[storage]\nstore_window_titles = true");
  focus("1", "firefox", "⠋ Docs");
  clock.advance(1000);
  emit("windowtitlev2>>1,⠙ Docs");
  emit("windowtitlev2>>99,janela em segundo plano");
  emit("windowtitlev2>>1,YouTube");
  assert.deepEqual(
    store.since(0).map((s) => s.title),
    ["Docs", "YouTube"],
  );
});

test("palavras e aplicativos bloqueados nunca são gravados", () => {
  const config = parseConfig(
    '[storage]\nstore_window_titles = true\n[privacy]\nblocked_app_classes = ["KeePassXC"]',
  );
  assert.equal(identify("firefox", "Meu Banco - Extrato", config).title, null);
  assert.deepEqual(identify("keepassxc", "cofre", config), { appClass: HIDDEN, title: null });
});

test("tempo suspenso não conta como uso", () => {
  const { clock, store, tracker, focus } = setup();
  focus("1", "zed");
  clock.advance(10_000);
  tracker.beat();
  clock.suspend(3_600_000);
  tracker.beat();
  clock.advance(5000);
  tracker.end();
  assert.deepEqual(
    store.since(0).map((s) => s.durationMs),
    [10_000, 5000],
  );
});

test("configuração inválida falha em vez de afrouxar", () => {
  assert.throws(() => parseConfig('[storage]\nstore_window_titles = "false"'), ConfigError);
  assert.throws(() => parseConfig("[storage]\nstore_window_title = true"), ConfigError);
  assert.throws(() => parseConfig("[capture]\nsave_images = true"), ConfigError);
  assert.throws(() => parseConfig("[storage"), ConfigError);
});

test("navegador guarda só o rótulo do site, nunca o título", () => {
  const { clock, store, emit, focus } = setup();
  focus("1", "helium", "(3) Vídeo secreto - YouTube - Helium");
  clock.advance(1000);
  emit("windowtitlev2>>1,Outro vídeo - YouTube - Helium");
  emit("windowtitlev2>>1,Como usar o YouTube - Stack Overflow - Helium");
  clock.advance(1000);
  emit("windowtitlev2>>1,Extrato da conta - Helium");
  assert.deepEqual(
    store.since(0).map((s) => s.title),
    ["YouTube", "Stack Overflow", null],
  );
  assert.equal(siteLabel("kitty", "vim - GitHub"), null);
  assert.equal(siteLabel("helium", "GitHub - dono/repo: descrição - Helium"), "GitHub");
  assert.equal(siteLabel("firefox", "(2) WhatsApp — Mozilla Firefox"), "WhatsApp");
});

test("aplicativo bloqueado continua oculto quando o título muda", () => {
  const { store, emit, focus } = setup(
    '[storage]\nstore_window_titles = true\n[privacy]\nblocked_app_classes = ["KeePassXC"]',
  );
  focus("1", "keepassxc", "cofre");
  emit("windowtitlev2>>1,conteúdo do cofre");
  assert.deepEqual(
    store.since(0).map((s) => [s.appClass, s.title]),
    [[HIDDEN, null]],
  );
});
