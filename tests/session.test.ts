import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Tracker } from "../src/collectors/hyprland/tracker.js";
import { parseConfig } from "../src/config/config.js";
import { Session } from "../src/session/session.js";
import { message, str, uint, watchIdle } from "../src/session/wayland-idle.js";
import { ActivityStore } from "../src/storage/db.js";

function fakeClock() {
  let wall = 1_000_000;
  let mono = 0;
  return {
    clock: { wall: () => wall, mono: () => mono },
    pass: (ms: number) => {
      wall += ms;
      mono += ms;
    },
    sleep: (ms: number) => {
      wall += ms;
    },
  };
}

test("pausa vence bloqueio, que vence ocioso; só o que não é ativo vira período", () => {
  const store = new ActivityStore(":memory:");
  const time = fakeClock();
  const session = new Session(store.periods, () => {}, time.clock);
  session.set("idle", true);
  time.pass(60_000);
  session.set("locked", true);
  time.pass(30_000);
  session.set("paused", true);
  assert.equal(session.state, "paused_by_user");
  time.pass(10_000);
  session.set("paused", false);
  session.set("locked", false);
  session.set("idle", false);
  time.pass(5000);
  assert.equal(session.state, "active");
  assert.deepEqual(
    store
      .periodsSince(0)
      .filter((p) => p.durationMs > 0)
      .map((p) => [p.state, p.durationMs]),
    [
      ["idle", 60_000],
      ["locked", 30_000],
      ["paused_by_user", 10_000],
    ],
  );
});

test("suspensão vira um período próprio", () => {
  const store = new ActivityStore(":memory:");
  const time = fakeClock();
  const session = new Session(store.periods, () => {}, time.clock);
  time.sleep(3_600_000);
  assert.equal(session.tick(), true);
  assert.equal(session.tick(), false);
  assert.deepEqual(
    store.periodsSince(0).map((p) => [p.state, p.durationMs]),
    [["suspended", 3_600_000]],
  );
});

test("tempo ocioso não conta, e a janela em foco volta depois", () => {
  const store = new ActivityStore(":memory:");
  const time = fakeClock();
  const tracker = new Tracker(store, parseConfig(""), time.clock);
  tracker.focus("1", "zed", "");
  time.pass(1000);
  tracker.setActive(false);
  time.pass(60_000);
  tracker.focus("2", "kitty", ""); // troca durante a pausa: lembrada, não gravada
  tracker.setActive(true);
  time.pass(2000);
  tracker.end();
  assert.deepEqual(
    store.since(0).map((s) => [s.appClass, s.durationMs]),
    [
      ["zed", 1000],
      ["kitty", 2000],
    ],
  );
});

test("lê ocioso e retorno de um compositor Wayland", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "idle-"));
  const path = join(dir, "wayland-0");
  let client: Socket | undefined;
  const global = (name: number, iface: string) => message(2, 0, uint(name), str(iface), uint(1));
  const server = createServer((socket) => {
    client = socket;
    let step = 0;
    socket.on("data", () => {
      step++;
      if (step === 1) {
        socket.write(
          Buffer.concat([
            global(1, "wl_seat"),
            global(2, "ext_idle_notifier_v1"),
            message(3, 0, uint(0)),
          ]),
        );
      } else {
        // Metade de cada vez: a mensagem pode chegar partida.
        const done = message(7, 0, uint(0));
        socket.write(done.subarray(0, 5));
        setTimeout(() => socket.write(done.subarray(5)), 10);
      }
    });
  });
  await new Promise<void>((done) => server.listen(path, done));
  const events: string[] = [];
  const stop = watchIdle({
    socketPath: path,
    timeoutMs: 1000,
    onIdle: () => events.push("ocioso"),
    onResume: () => events.push("voltou"),
    onAvailability: (ok) => events.push(ok ? "ligado" : "indisponível"),
  });
  t.after(() => {
    stop();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await sleep(100);
  client?.write(Buffer.concat([message(6, 0), message(6, 1)]));
  await sleep(50);
  assert.deepEqual(events, ["ligado", "ocioso", "voltou"]);
});
