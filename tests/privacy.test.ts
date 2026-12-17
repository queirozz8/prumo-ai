import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type NotificationEvent,
  type Notifier,
  parseSignal,
} from "../src/notifications/notifier.js";
import { warnBeforeCapture } from "../src/privacy/capture-warning.js";
import { findSecret } from "../src/privacy/secrets.js";
import { checkResources } from "../src/resource-guard/guard.js";

function fakeNotifier(overrides: Partial<Notifier> = {}) {
  let handler: (event: NotificationEvent) => void = () => {};
  const shown: string[] = [];
  const closed: number[] = [];
  const actionIds: string[][] = [];
  const notifier: Notifier = {
    visible: async () => true,
    show: async ({ title, actions }) => {
      shown.push(title);
      actionIds.push((actions ?? []).map(([id]) => id));
      return 7;
    },
    close: async (id) => {
      closed.push(id);
    },
    listen: async (next) => {
      handler = next;
      return () => {};
    },
    ...overrides,
  };
  return { notifier, shown, closed, actionIds, emit: (event: NotificationEvent) => handler(event) };
}

test("aviso: conta até o fim, fecha a notificação e respeita cancelar e pausar", async () => {
  const quiet = fakeNotifier();
  assert.equal(await warnBeforeCapture(quiet.notifier, 3, "x", async () => {}), "proceed");
  assert.deepEqual(quiet.shown.length, 3);
  assert.deepEqual(quiet.closed, [7]);

  for (const [event, expected] of [
    [{ id: 7, action: "cancel" }, "cancelled"],
    [{ id: 7, action: "pause" }, "paused"],
    [{ id: 7, closed: 2 }, "cancelled"],
    [{ lost: true }, "unavailable"],
    [{ id: 99, action: "cancel" }, "proceed"],
  ] as const) {
    const fake = fakeNotifier();
    const result = await warnBeforeCapture(fake.notifier, 3, "x", async () => fake.emit(event));
    assert.equal(result, expected, JSON.stringify(event));
  }
});

test("aviso sem permissão de pausar não oferece o botão de pausar", async () => {
  for (const [allowPause, expected] of [
    [true, ["cancel", "pause"]],
    [false, ["cancel"]],
  ] as const) {
    const { notifier, actionIds } = fakeNotifier();
    await warnBeforeCapture(notifier, 2, "x", async () => {}, allowPause);
    assert.deepEqual(actionIds[0], expected);
  }
});

test("aviso que não aparece nunca vale como consentimento", async () => {
  const fail = async () => {
    throw new Error("sem servidor");
  };
  for (const overrides of [{ visible: async () => false }, { show: fail }, { listen: fail }]) {
    const { notifier } = fakeNotifier(overrides);
    assert.equal(await warnBeforeCapture(notifier, 2, "x", async () => {}), "unavailable");
  }
});

test("lê os sinais do gdbus monitor", () => {
  const prefix = "/org/freedesktop/Notifications: org.freedesktop.Notifications.";
  assert.deepEqual(parseSignal(`${prefix}ActionInvoked (uint32 12, 'cancel')`), {
    id: 12,
    action: "cancel",
  });
  assert.deepEqual(parseSignal(`${prefix}NotificationClosed (uint32 12, uint32 2)`), {
    id: 12,
    closed: 2,
  });
  assert.equal(parseSignal("The name org.freedesktop.Notifications is owned by :1.2"), null);
});

test("reconhece formatos comuns de segredo e deixa texto normal passar", () => {
  for (const text of [
    `sk-ant-${"a".repeat(30)}`,
    `ghp_${"b".repeat(36)}`,
    "OPENAI_API_KEY=abc123456",
    "postgres://user:hunter2@db/app",
    "cat .env.local",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
  ]) {
    assert.notEqual(findSecret(text), null, text);
  }
  for (const text of ["YouTube 120 segundos", "const total = count", '{"helium":60}']) {
    assert.equal(findSecret(text), null, text);
  }
});

test("ResourceGuard: só recusa carga sustentada ou pouca memória", async () => {
  const config = {
    enabled: true,
    maxCpuPercent: 50,
    cpuHighDurationSeconds: 20,
    minAvailableMemoryMb: 3000,
  };
  const sources = (busy: number[], freeKb = 8_000_000) => {
    let total = 0;
    let idle = 0;
    let call = 0;
    return {
      meminfo: async () => `MemAvailable: ${freeKb} kB\n`,
      stat: async () => {
        if (call > 0) {
          total += 100;
          idle += 100 - (busy[call - 1] ?? 0);
        }
        call++;
        return `cpu  ${total - idle} 0 0 ${idle} 0 0 0 0 0 0\n`;
      },
      wait: async () => {},
    };
  };
  assert.deepEqual(await checkResources(config, sources([90, 90, 90, 90])), {
    ok: false,
    reason: "CPU acima de 90%",
  });
  assert.deepEqual(await checkResources(config, sources([90, 10])), { ok: true });
  assert.deepEqual(await checkResources(config, sources([], 1_000_000)), {
    ok: false,
    reason: "memória livre 977 MB",
  });
  const broken = { ...sources([]), meminfo: async () => Promise.reject(new Error("x")) };
  assert.equal((await checkResources(config, broken)).ok, false);
});
