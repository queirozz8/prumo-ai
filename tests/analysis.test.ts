import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { assess } from "../src/analysis/assess.js";
import { formatReport } from "../src/analysis/report.js";
import { ConfigError, parseConfig } from "../src/config/config.js";
import { askOllama, validate } from "../src/llm/ollama.js";
import type { Notifier } from "../src/notifications/notifier.js";
import { Analyzer } from "../src/scheduler/analyzer.js";
import type { SessionState } from "../src/session/session.js";
import { ActivityStore } from "../src/storage/db.js";

const MIN = 60_000;
const NOW = 100 * MIN;

// Cada item: [app, rótulo, minutos], em sequência terminando em NOW.
function fill(store: ActivityStore, items: Array<[string, string | null, number]>) {
  let at = NOW - items.reduce((sum, [, , minutes]) => sum + minutes * MIN, 0);
  for (const [appClass, title, minutes] of items) {
    const id = store.open({ appClass, title }, at);
    at += minutes * MIN;
    store.update(id, at, minutes * MIN);
  }
}

function play(store: ActivityStore, label: "phonk" | "unknown", minutes: number) {
  const id = store.media.open(
    {
      player: "spotify",
      status: "Playing",
      title: "Faixa Secreta",
      artist: "Artista",
      genre: null,
      label,
      confidence: "medium",
    },
    NOW - minutes * MIN,
  );
  store.media.update(id, NOW, minutes * MIN);
}

const look = (store: ActivityStore, toml = "") =>
  assess(store.since(0), store.mediaSince(0), NOW, 10 * MIN, parseConfig(toml));

test("o YouTube anterior continua contando com o Zed aberto na hora da análise", () => {
  const store = new ActivityStore(":memory:");
  fill(store, [
    ["helium", "YouTube", 7],
    ["zed", null, 3],
  ]);
  const result = look(store);
  assert.equal(result.categoriesMs.entertainment, 7 * MIN);
  assert.equal(result.categoriesMs.development, 3 * MIN);
  assert.match(result.alert?.body ?? "", /YouTube ficou em primeiro plano por 7 min 00 s/);
  assert.match(result.alert?.title ?? "", /procrastina/);
  assert.equal(result.judge, true);
  assert.equal(look(store, '[categories]\nyoutube = "study"').alert, null);
});

test("desconhecido continua desconhecido e música sozinha não alerta", () => {
  const store = new ActivityStore(":memory:");
  fill(store, [
    ["helium", null, 8],
    ["zed", null, 2],
  ]);
  play(store, "phonk", 6);
  const result = look(store);
  assert.equal(result.categoriesMs.unknown, 8 * MIN);
  assert.equal(result.alert, null);
  const lax = "[media.classification]\nrequire_non_work_context_for_alert = false";
  assert.notEqual(look(store, lax).alert, null);
});

test("phonk junto com entretenimento alerta antes do limite", () => {
  const store = new ActivityStore(":memory:");
  fill(store, [
    ["zed", null, 7],
    ["helium", "YouTube", 3],
  ]);
  assert.equal(look(store).alert, null);
  play(store, "phonk", 3);
  const result = look(store);
  assert.match(result.alert?.body ?? "", /phonk/);
  assert.equal(result.observations.find((o) => o.signal === "phonk")?.confidence, "medium");
});

test("pouco dado não vira classificação", () => {
  const store = new ActivityStore(":memory:");
  fill(store, [["helium", "YouTube", 1]]);
  const result = look(store);
  assert.deepEqual(
    result.observations.map((o) => o.signal),
    ["insufficient_data"],
  );
  assert.equal(result.alert, null);
});

test("configuração nova: valores perigosos são recusados", () => {
  for (const toml of [
    '[analysis]\nollama_url = "http://exemplo.com:11434"',
    '[analysis]\nollama_url = "http://127.0.0.1.exemplo.com"',
    "[general]\npre_capture_warning_seconds = 0",
    '[categories]\nzed = "trabalho"',
    "[capture]\nenabled = 1",
  ]) {
    assert.throws(() => parseConfig(toml), ConfigError, toml);
  }
  assert.equal(
    parseConfig("[resource_guard]\nmax_cpu_percent = 70").resourceGuard.maxCpuPercent,
    70,
  );
});

const notifier = (shown: string[]): Notifier => ({
  visible: async () => true,
  show: async ({ body }) => shown.push(body),
  close: async () => {},
  listen: async () => () => {},
});

test("ciclo: pula quando parado ou pausado e não repete alerta em seguida", async () => {
  const store = new ActivityStore(":memory:");
  fill(store, [["helium", "YouTube", 10]]);
  const shown: string[] = [];
  let state: SessionState = "idle";
  const analyzer = new Analyzer({
    config: parseConfig(""),
    store,
    notifier: notifier(shown),
    state: () => state,
  });
  await analyzer.run(NOW);
  state = "paused_by_user";
  await analyzer.run(NOW);
  assert.equal(shown.length, 0);
  state = "active";
  await analyzer.run(NOW);
  await analyzer.run(NOW + MIN);
  assert.equal(shown.length, 1);
  assert.deepEqual(
    store.runsSince(0).map((r) => [r.status, r.alerted]),
    [
      ["skipped_idle", 0],
      ["skipped_paused", 0],
      ["completed", 1],
      ["completed", 0],
    ],
  );
  const data = { segments: store.since(0), media: [], periods: [], runs: store.runsSince(0) };
  const report = formatReport(data, 0, NOW, parseConfig(""));
  assert.match(report, /entretenimento\s+10 min/);
  assert.match(report, /2 feitas, 2 puladas, 1 com alerta/);
});

async function fakeOllama(content: unknown, model: object = { name: "pequeno:latest" }) {
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.url === "/api/tags") return response.end(JSON.stringify({ models: [model] }));
      bodies.push(body);
      response.end(JSON.stringify({ message: { content: JSON.stringify(content) } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, bodies, close: () => server.close() };
}

const ANSWER = { category: "lazer" };

test("a LLM decide o caso duvidoso, só com o título em foco, e respeita o ResourceGuard", async (t) => {
  const study = await fakeOllama({ category: "estudo" });
  const leisure = await fakeOllama(ANSWER);
  t.after(() => {
    study.close();
    leisure.close();
  });
  const at = (url: string) =>
    parseConfig(
      `[analysis]\nollama_enabled = true\nollama_model = "pequeno"\nollama_url = "${url}"`,
    );
  const store = new ActivityStore(":memory:");
  fill(store, [
    ["helium", "YouTube", 7],
    ["zed", null, 3],
  ]);
  play(store, "unknown", 5);
  const shown: string[] = [];
  const screen = async () => ({
    text: "um texto qualquer",
    titles: ["Aba aberta - YouTube", "Outra janela"],
  });
  const base = { store, notifier: notifier(shown), state: () => "active" as const, screen };
  const ok = async () => ({ ok: true as const });

  // Sem folga: nada de modelo, valem as regras.
  const busy = async () => ({ ok: false as const, reason: "CPU" });
  await new Analyzer({ ...base, config: at(study.url), guard: busy }).run(NOW);
  assert.equal(study.bodies.length, 0);
  assert.equal(shown.length, 1);
  // A LLM vê estudo: as regras alertariam, mas ela manda.
  await new Analyzer({ ...base, config: at(study.url), guard: ok }).run(NOW);
  assert.equal(shown.length, 1);
  await new Analyzer({ ...base, config: at(leisure.url), guard: ok }).run(NOW);
  assert.match(shown[1] ?? "", /A IA olhou a tela e viu lazer\. Volte/);

  const sent = JSON.parse(leisure.bodies[0] ?? "{}");
  assert.equal(sent.keep_alive, 0);
  assert.equal(sent.options.num_gpu, 0);
  assert.match(sent.messages[1].content, /^Título da página: Aba aberta - YouTube\n/);
  assert.doesNotMatch(leisure.bodies[0] ?? "", /Faixa Secreta|Artista|Outra janela/);
  const [skipped, used] = store.runsSince(0);
  assert.equal(skipped?.reason, "extras pulados: CPU");
  assert.deepEqual([used?.summary, used?.llmUsed], ["IA: estudo", 1]);
});

test("veredito de lazer abre a escada com o botão; a conferência separa foco, lazer, fuga e dúvida", async (t) => {
  const study = await fakeOllama({ category: "estudo" });
  const leisure = await fakeOllama(ANSWER);
  t.after(() => {
    study.close();
    leisure.close();
  });
  const at = (url: string) =>
    parseConfig(
      `[analysis]\nollama_enabled = true\nollama_model = "pequeno"\nollama_url = "${url}"`,
    );
  const store = new ActivityStore(":memory:");
  fill(store, [["helium", "YouTube", 10]]);
  const shown: Array<[string, unknown]> = [];
  const began: number[] = [];
  const active = { active: false, begin: async (id: number) => void began.push(id) };
  const ok = async () => ({ ok: true as const });
  const read = { text: "um texto", titles: ["YouTube"] };
  const make = (url: string, screen: () => Promise<unknown>) =>
    new Analyzer({
      config: at(url),
      store,
      notifier: {
        ...notifier([]),
        show: async ({ body, actions }) => shown.push([body, actions]) + 40,
      },
      state: () => "active",
      guard: ok,
      screen: screen as never,
      escalation: active,
    });

  await make(leisure.url, async () => read).run(NOW);
  assert.deepEqual(shown[0]?.[1], [["back", "Já voltei"]]);
  assert.deepEqual(began, [41]);
  active.active = true;
  await make(leisure.url, async () => read).run(NOW + 30 * MIN);
  assert.equal(shown.length, 1, "com a escada ativa o ciclo não alerta de novo");
  assert.equal(store.runsSince(0).at(-1)?.status, "skipped_busy");

  const check = (url: string, screen: () => Promise<unknown>) => make(url, screen).recheck();
  assert.deepEqual(await check(study.url, async () => read), { result: "focus" });
  assert.deepEqual(await check(leisure.url, async () => read), { result: "lazer" });
  assert.deepEqual(await check(leisure.url, async () => ({ skipped: "aviso: cancelled" })), {
    result: "evaded",
    reason: "aviso: cancelled",
  });
  assert.equal(
    (await check(leisure.url, async () => ({ skipped: "janela sensível à vista" }))).result,
    "unknown",
  );
});

test("jogo alerta direto, sem ler a tela nem chamar a LLM", async () => {
  const store = new ActivityStore(":memory:");
  fill(store, [["steam_app_730", null, 9]]);
  const shown: string[] = [];
  await new Analyzer({
    config: parseConfig('[analysis]\nollama_enabled = true\nollama_model = "pequeno"'),
    store,
    notifier: notifier(shown),
    state: () => "active",
    screen: async () => assert.fail("não deveria ler a tela"),
  }).run(NOW);
  assert.match(shown[0] ?? "", /Jogo ficou em primeiro plano por 9 min/);
});

test("Ollama: modelo remoto, ausente, resposta estranha ou servidor fora caem nas regras", async (t) => {
  const store = new ActivityStore(":memory:");
  fill(store, [["zed", null, 10]]);
  const assessment = look(store);
  const config = { model: "pequeno", numGpu: 0, gpuMaxWatts: 90, timeoutSeconds: 2 };
  const cloud = await fakeOllama(ANSWER, { name: "pequeno:latest", remote_host: "https://x" });
  const odd = await fakeOllama({ ...ANSWER, command: "rm" });
  t.after(() => {
    cloud.close();
    odd.close();
  });
  await assert.rejects(askOllama({ ...config, url: cloud.url }, assessment), /remoto recusado/);
  assert.equal(cloud.bodies.length, 0);
  await assert.rejects(
    askOllama({ ...config, url: odd.url, model: "outro" }, assessment),
    /não instalado/,
  );
  await assert.rejects(askOllama({ ...config, url: odd.url }, assessment), /fora do formato/);
  await assert.rejects(askOllama({ ...config, url: "http://127.0.0.1:1" }, assessment));
  assert.throws(() => validate(null), /fora do formato/);
});
