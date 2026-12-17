import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

export interface GuardConfig {
  enabled: boolean;
  maxCpuPercent: number;
  cpuHighDurationSeconds: number;
  minAvailableMemoryMb: number;
}

export interface GuardSources {
  stat(): Promise<string>;
  meminfo(): Promise<string>;
  wait(ms: number): Promise<unknown>;
}

export type GuardResult = { ok: true } | { ok: false; reason: string };

const procSources: GuardSources = {
  stat: () => readFile("/proc/stat", "utf8"),
  meminfo: () => readFile("/proc/meminfo", "utf8"),
  wait: (ms) => sleep(ms),
};

const SLICE_SECONDS = 5;

export function parseCpu(stat: string): { idle: number; total: number } {
  const values = (/^cpu\s+(.*)$/m.exec(stat)?.[1] ?? "").trim().split(/\s+/).map(Number);
  // user nice system idle iowait irq softirq steal; guest já está dentro de user.
  const total = values.slice(0, 8).reduce((sum, value) => sum + value, 0);
  return { idle: (values[3] ?? 0) + (values[4] ?? 0), total };
}

export function parseAvailableMb(meminfo: string): number {
  return Number(/^MemAvailable:\s+(\d+) kB/m.exec(meminfo)?.[1] ?? 0) / 1024;
}

// Medição pontual, só quando vai haver tarefa cara. Na dúvida (sem leitura), recusa.
export async function checkResources(
  config: GuardConfig,
  sources: GuardSources = procSources,
): Promise<GuardResult> {
  if (!config.enabled) return { ok: true };
  try {
    const available = parseAvailableMb(await sources.meminfo());
    if (available < config.minAvailableMemoryMb) {
      return { ok: false, reason: `memória livre ${Math.round(available)} MB` };
    }
    const slices = Math.max(1, Math.ceil(config.cpuHighDurationSeconds / SLICE_SECONDS));
    const duration = (config.cpuHighDurationSeconds * 1000) / slices;
    let before = parseCpu(await sources.stat());
    let lowest = 100;
    for (let i = 0; i < slices; i++) {
      await sources.wait(duration);
      const after = parseCpu(await sources.stat());
      const total = after.total - before.total;
      if (total <= 0) return { ok: false, reason: "não consegui medir a CPU" };
      const busy = 100 * (1 - (after.idle - before.idle) / total);
      // Carga "sustentada": um trecho abaixo do limite já libera.
      if (busy <= config.maxCpuPercent) return { ok: true };
      lowest = Math.min(lowest, busy);
      before = after;
    }
    return { ok: false, reason: `CPU acima de ${Math.round(lowest)}%` };
  } catch {
    return { ok: false, reason: "não consegui medir os recursos" };
  }
}
