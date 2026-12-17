import assert from "node:assert/strict";
import { test } from "node:test";
import type { Effects } from "../src/consequences/effects.js";
import { type Check, Escalation } from "../src/consequences/escalation.js";
import type { Notification, Notifier } from "../src/notifications/notifier.js";

function setup(checks: Check[]) {
  const calls: string[] = [];
  const shown: Notification[] = [];
  const effects: Effects = {
    grayscale: async (on) => void calls.push(on ? "cinza" : "cor"),
    penalty: async (seconds) => void calls.push(`castigo ${seconds}`),
    release: async () => void calls.push("solto"),
  };
  const notifier: Notifier = {
    visible: async () => true,
    show: async (notification) => {
      shown.push(notification);
      return 40 + shown.length;
    },
    close: async () => {},
    listen: async () => () => {},
  };
  const escalation = new Escalation({
    effects,
    notifier,
    recheck: async () => checks.shift() ?? { result: "unknown" },
    recheckMs: 60_000,
    penaltySeconds: [120, 300],
  });
  return { escalation, calls, shown };
}

test("escada: preto e branco, depois castigo maior a cada conferência com lazer, até a IA ver foco", async () => {
  const { escalation, calls, shown } = setup([
    { result: "lazer" },
    { result: "lazer" },
    { result: "focus" },
  ]);
  await escalation.begin(7);
  assert.equal(escalation.level, 1);
  assert.deepEqual(calls, ["cinza"]);

  escalation.onAction(99, "back"); // clique de outra notificação: ignorado
  escalation.onAction(7, "back");
  await new Promise((done) => setImmediate(done));
  assert.equal(escalation.level, 2);
  assert.deepEqual(calls, ["cinza", "castigo 120"]);
  assert.match(shown[0]?.title ?? "", /Castigo de 2 min/);
  assert.deepEqual(shown[0]?.actions, [["back", "Já voltei"]]);
  assert.equal(shown[0]?.replaces, 7);

  escalation.onAction(41, "back");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(calls, ["cinza", "castigo 120", "castigo 300"]);

  escalation.onAction(42, "back");
  await new Promise((done) => setImmediate(done));
  assert.equal(escalation.level, 0);
  assert.equal(calls.at(-1), "cor");
  assert.match(shown.at(-1)?.body ?? "", /A cor voltou/);
  await escalation.stop();
});

test("escada: cancelar a leitura conta como fuga e não conseguir conferir 3 vezes libera", async () => {
  const evaded = setup([{ result: "evaded", reason: "aviso: cancelled" }]);
  await evaded.escalation.begin(7);
  evaded.escalation.onAction(7, "back");
  await new Promise((done) => setImmediate(done));
  assert.equal(evaded.escalation.level, 2);
  assert.match(evaded.shown[0]?.body ?? "", /conta como fuga/);
  await evaded.escalation.stop();

  const stuck = setup([{ result: "unknown" }, { result: "unknown" }, { result: "unknown" }]);
  await stuck.escalation.begin(7);
  for (let i = 0; i < 3; i++) {
    stuck.escalation.onAction(i === 0 ? 7 : 40 + i, "back");
    await new Promise((done) => setImmediate(done));
  }
  assert.equal(stuck.escalation.level, 0);
  assert.equal(stuck.calls.at(-1), "cor");
  await stuck.escalation.stop();
});
