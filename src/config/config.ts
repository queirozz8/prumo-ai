import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "smol-toml";

export interface Config {
  general: { enabled: boolean };
  storage: { retentionDays: number; storeWindowTitles: boolean };
  privacy: { blockedAppClasses: string[]; blockedTitleKeywords: string[] };
}

export class ConfigError extends Error {}

const DEFAULTS: Config = {
  general: { enabled: true },
  storage: { retentionDays: 7, storeWindowTitles: false },
  privacy: {
    blockedAppClasses: [],
    blockedTitleKeywords: ["password", "senha", "bank", "banco", "1password", "bitwarden"],
  },
};

type Check = (value: unknown) => boolean;

const isBool: Check = (v) => typeof v === "boolean";
const isDays: Check = (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 365;
const isStrings: Check = (v) =>
  Array.isArray(v) && v.every((item) => typeof item === "string" && item.trim() !== "");

// Chave desconhecida é erro: um "store_window_title" digitado errado não pode passar calado.
const SCHEMA: Record<string, Record<string, [keyof never, Check, string]>> = {
  general: { enabled: ["enabled", isBool, "true ou false"] },
  storage: {
    retention_days: ["retentionDays", isDays, "um inteiro de 1 a 365"],
    store_window_titles: ["storeWindowTitles", isBool, "true ou false"],
  },
  privacy: {
    blocked_app_classes: ["blockedAppClasses", isStrings, "uma lista de textos não vazios"],
    blocked_title_keywords: ["blockedTitleKeywords", isStrings, "uma lista de textos não vazios"],
  },
};

export function parseConfig(source: string): Config {
  let raw: Record<string, unknown>;
  try {
    raw = parse(source);
  } catch (error) {
    throw new ConfigError(`TOML inválido: ${(error as Error).message}`);
  }
  const config = structuredClone(DEFAULTS) as unknown as Record<string, Record<string, unknown>>;
  for (const [section, values] of Object.entries(raw)) {
    const fields = SCHEMA[section];
    if (!fields || typeof values !== "object" || values === null) {
      throw new ConfigError(`Seção desconhecida: [${section}]`);
    }
    for (const [key, value] of Object.entries(values)) {
      const field = fields[key];
      if (!field) throw new ConfigError(`Chave desconhecida: ${section}.${key}`);
      const [name, check, expected] = field;
      if (!check(value)) throw new ConfigError(`${section}.${key} deve ser ${expected}`);
      (config[section] as Record<string, unknown>)[name as string] = value;
    }
  }
  return config as unknown as Config;
}

export function loadConfig(path = process.env.FOCUS_SUPERVISOR_CONFIG): Config {
  const file = resolve(path ?? "config.toml");
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    // Sem arquivo, valem os padrões restritivos. Caminho explícito que falha é erro.
    if (!path && (error as NodeJS.ErrnoException).code === "ENOENT") return parseConfig("");
    throw new ConfigError(`Não consegui ler ${file}: ${(error as Error).message}`);
  }
  return parseConfig(source);
}

export function dataDir(): string {
  const base = process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
  return join(base, "focus-supervisor");
}

export function runtimeDir(): string {
  const dir = process.env.XDG_RUNTIME_DIR;
  if (!dir) throw new ConfigError("XDG_RUNTIME_DIR não está definido");
  return dir;
}
