import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { parseConfig } from "../src/config/config.js";
import { controlPath, send } from "../src/control.js";
import { startDaemon } from "../src/daemon.js";
import { ActivityStore } from "../src/storage/db.js";

async function fakeHyprland(runtime: string, signature: string, appClass: string) {
  const dir = join(runtime, "hypr", signature);
  mkdirSync(dir, { recursive: true });
  const clients: Socket[] = [];
  const events = createServer((socket) => clients.push(socket));
  let locked = false;
  const requests = createServer((socket) => {
    socket.once("data", (chunk) =>
      socket.end(
        JSON.stringify(
          String(chunk) === "j/locked" ? { locked } : { address: "0x1", class: appClass },
        ),
      ),
    );
  });
  await new Promise<void>((done) => events.listen(join(dir, ".socket2.sock"), done));
  await new Promise<void>((done) => requests.listen(join(dir, ".socket.sock"), done));
  return {
    lock: (value: boolean) => {
      locked = value;
    },
    emit: (line: string) => {
      for (const client of clients) client.write(`${line}\n`);
    },
    close: () => {
      for (const client of clients) client.destroy();
      events.close();
      requests.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await sleep(10);
  assert.ok(check(), "condição não atingida");
}

test("reconecta quando o Hyprland reinicia com outra assinatura e aceita parar", async (t) => {
  const runtime = mkdtempSync(join(tmpdir(), "focus-"));
  const path = join(runtime, "activity.db");
  const reader = new ActivityStore(path);
  const apps = () => reader.since(0).map((s) => s.appClass);
  const first = await fakeHyprland(runtime, "antiga", "zed");
  // Sem isto, uma falha no meio deixa os servidores abertos e o teste trava em vez de falhar.
  t.after(() => first.close());
  const options = {
    config: parseConfig("[media]\nenabled = false\n[idle]\nenabled = false"),
    runtime,
    signature: "antiga",
    minDelayMs: 10,
  };
  const messages: string[] = [];
  const stop = await startDaemon({
    ...options,
    store: new ActivityStore(path),
    log: (message) => messages.push(message),
  });
  try {
    await until(() => apps().includes("zed"));
    first.emit("activewindow>>kitty,x");
    first.emit("activewindowv2>>2");
    await until(() => apps().includes("kitty"));

    await assert.rejects(
      startDaemon({ ...options, store: new ActivityStore(":memory:") }),
      /já está rodando/,
    );

    first.close();
    const second = await fakeHyprland(runtime, "nova", "firefox");
    t.after(() => second.close());
    await until(() => apps().includes("firefox"));
    assert.equal(await send(controlPath(runtime), "status"), "coletando");
    await send(controlPath(runtime), "stop");
    await sleep(50);
    await assert.rejects(send(controlPath(runtime), "status"));
    assert.equal(messages.at(-1), "encerrado");
  } finally {
    stop();
    reader.close();
    rmSync(runtime, { recursive: true, force: true });
  }
});

test("com allow_pause = false, pausar, retomar e parar são recusados", async (t) => {
  const runtime = mkdtempSync(join(tmpdir(), "focus-"));
  const hyprland = await fakeHyprland(runtime, "a", "zed");
  const stop = await startDaemon({
    config: parseConfig(
      "[media]\nenabled = false\n[idle]\nenabled = false\n[general]\nallow_pause = false",
    ),
    runtime,
    signature: "a",
    store: new ActivityStore(join(runtime, "activity.db")),
  });
  t.after(() => {
    stop();
    hyprland.close();
    rmSync(runtime, { recursive: true, force: true });
  });
  const socket = controlPath(runtime);
  for (const command of ["pause", "resume", "stop"] as const) {
    assert.match(await send(socket, command), /^recusado/);
  }
  assert.match(await send(socket, "status"), /coletando/);
});

test("tela bloqueada e pausa param a contagem", async (t) => {
  const runtime = mkdtempSync(join(tmpdir(), "focus-"));
  const path = join(runtime, "activity.db");
  const reader = new ActivityStore(path);
  const hyprland = await fakeHyprland(runtime, "a", "zed");
  const stop = await startDaemon({
    config: parseConfig("[media]\nenabled = false\n[idle]\nenabled = false"),
    runtime,
    signature: "a",
    lockPollMs: 20,
    store: new ActivityStore(path),
  });
  t.after(() => {
    stop();
    hyprland.close();
    reader.close();
    rmSync(runtime, { recursive: true, force: true });
  });
  const socket = controlPath(runtime);
  const states = () => reader.periodsSince(0).map((p) => p.state);
  await until(() => reader.since(0).length === 1);

  hyprland.lock(true);
  await until(() => states().includes("locked"));
  assert.match(await send(socket, "status"), /bloqueada/);
  hyprland.emit("activewindow>>kitty,x");
  hyprland.emit("activewindowv2>>2");
  await sleep(50);
  assert.equal(reader.since(0).length, 1);
  hyprland.lock(false);
  await until(() => reader.since(0).length === 2);

  assert.equal(await send(socket, "pause"), "pausado");
  hyprland.emit("activewindow>>firefox,x");
  hyprland.emit("activewindowv2>>3");
  await sleep(50);
  assert.equal(reader.since(0).length, 2);
  assert.equal(await send(socket, "resume"), "coletando");
  assert.equal(reader.since(0).at(-1)?.appClass, "firefox");
  assert.deepEqual(states(), ["locked", "paused_by_user"]);
});
