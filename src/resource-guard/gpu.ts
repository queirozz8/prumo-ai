import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Só usa a placa AMD se o limite de energia dela estiver aplicado e ela estiver folgada.
// Sem o perfil do CoreCtrl o limite volta ao de fábrica. Na dúvida, CPU.
export async function gpuSafe(
  maxWatts: number,
  root = "/sys/class/drm",
  intervalMs = 200,
): Promise<boolean> {
  try {
    const read = async (path: string) => (await readFile(path, "utf8")).trim();
    let found = false;
    for (const card of await readdir(root)) {
      if (!/^card\d+$/.test(card)) continue;
      const device = join(root, card, "device");
      if ((await read(join(device, "vendor"))) !== "0x1002") continue;
      const [hwmon] = await readdir(join(device, "hwmon"));
      if (!hwmon) return false;
      const cap = Number(await read(join(device, "hwmon", hwmon, "power1_cap"))) / 1_000_000;
      // A leitura pula de 0 a 99% só com o desktop: vale a média de alguns instantes.
      let busy = 0;
      for (let i = 0; i < 10; i++) {
        busy += Number(await read(join(device, "gpu_busy_percent"))) / 10;
        await sleep(intervalMs);
      }
      if (!(cap > 0 && cap <= maxWatts && busy <= 60)) return false;
      found = true;
    }
    return found;
  } catch {
    return false;
  }
}
