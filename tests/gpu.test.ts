import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gpuSafe } from "../src/resource-guard/gpu.js";

test("GPU só com o limite de energia aplicado e a placa folgada", async () => {
  const root = await mkdtemp(join(tmpdir(), "fs-gpu-"));
  const device = join(root, "card1", "device");
  const hwmon = join(device, "hwmon", "hwmon0");
  await mkdir(hwmon, { recursive: true });
  const set = async (watts: number, busy: number) => {
    await writeFile(join(hwmon, "power1_cap"), `${watts * 1_000_000}\n`);
    await writeFile(join(device, "gpu_busy_percent"), `${busy}\n`);
  };
  await writeFile(join(device, "vendor"), "0x1002\n");

  await set(90, 3);
  assert.equal(await gpuSafe(90, root, 0), true);
  await set(145, 3); // limite de fábrica: CoreCtrl não aplicou o perfil
  assert.equal(await gpuSafe(90, root, 0), false);
  await set(90, 95); // jogo rodando
  assert.equal(await gpuSafe(90, root, 0), false);
  assert.equal(await gpuSafe(90, join(root, "nada"), 0), false);
  await rm(root, { recursive: true });
});
