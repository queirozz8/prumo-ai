import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "smol-toml";
import { CATEGORIES, type Category, DEFAULT_CATEGORIES } from "../analysis/categories.js";

export interface Config {
  general: {
    enabled: boolean;
    intervalSeconds: number;
    preCaptureWarningSeconds: number;
    allowPause: boolean;
  };
  idle: { enabled: boolean; idleAfterSeconds: number; trackMedia: boolean };
  resourceGuard: {
    enabled: boolean;
    maxCpuPercent: number;
    cpuHighDurationSeconds: number;
    minAvailableMemoryMb: number;
    llmTimeoutSeconds: number;
  };
  analysis: {
    ruleBasedEnabled: boolean;
    ollamaEnabled: boolean;
    ollamaModel: string;
    ollamaUrl: string;
    ollamaNumGpu: number;
    ollamaGpuMaxWatts: number;
  };
  alerts: { enabled: boolean; entertainmentMinutes: number; cooldownMinutes: number };
  consequences: { enabled: boolean; recheckMinutes: number; penaltySeconds: number[] };
  capture: {
    enabled: boolean;
    studyKeywords: string[];
    skipTitleKeywords: string[];
    sendTextToLlm: boolean;
  };
  categories: Record<string, Category>;
  storage: {
    retentionDays: number;
    storeWindowTitles: boolean;
    storeSiteLabels: boolean;
    storeMediaTitles: boolean;
  };
  media: {
    enabled: boolean;
    players: string[];
    classification: {
      phonkKeywords: string[];
      phonkArtists: string[];
      phonkTracks: string[];
      phonkIsFocusRisk: boolean;
      requireNonWorkContextForAlert: boolean;
    };
  };
  privacy: { blockedAppClasses: string[]; blockedTitleKeywords: string[] };
}

export class ConfigError extends Error {}

const DEFAULTS: Config = {
  general: { enabled: true, intervalSeconds: 600, preCaptureWarningSeconds: 5, allowPause: true },
  idle: { enabled: true, idleAfterSeconds: 300, trackMedia: true },
  resourceGuard: {
    enabled: true,
    maxCpuPercent: 50,
    cpuHighDurationSeconds: 20,
    minAvailableMemoryMb: 3000,
    llmTimeoutSeconds: 30,
  },
  analysis: {
    ruleBasedEnabled: true,
    ollamaEnabled: false,
    ollamaModel: "",
    ollamaUrl: "http://127.0.0.1:11434",
    ollamaNumGpu: 0, // CPU por padrão: a fonte do PC não aguenta pico de GPU
    ollamaGpuMaxWatts: 90,
  },
  alerts: { enabled: true, entertainmentMinutes: 6, cooldownMinutes: 20 },
  consequences: { enabled: false, recheckMinutes: 5, penaltySeconds: [120, 300, 600] },
  capture: {
    enabled: false,
    studyKeywords: ["aula", "curso", "tutorial", "documentação", "documentation", "exercício"],
    // Conversas e e-mail ficam fora da imagem.
    skipTitleKeywords: ["whatsapp", "gmail", "discord", "telegram"],
    sendTextToLlm: true,
  },
  categories: DEFAULT_CATEGORIES,
  storage: {
    retentionDays: 7,
    storeWindowTitles: false,
    storeSiteLabels: true,
    storeMediaTitles: true,
  },
  media: {
    enabled: true,
    players: ["spotify"],
    classification: {
      phonkKeywords: ["phonk"],
      phonkArtists: [],
      phonkTracks: [],
      phonkIsFocusRisk: true,
      requireNonWorkContextForAlert: true,
    },
  },
  privacy: {
    blockedAppClasses: [],
    blockedTitleKeywords: ["password", "senha", "bank", "banco", "1password", "bitwarden"],
  },
};

type Check = (value: unknown) => boolean;

const isBool: Check = (v) => typeof v === "boolean";
const isDays: Check = (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 365;
const between =
  (min: number, max: number): Check =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
// Só o próprio computador: nada do histórico pode sair para a rede.
const isLoopback: Check = (v) =>
  typeof v === "string" && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?\/?$/.test(v);
const isSeconds: Check = (v) =>
  Array.isArray(v) && v.length <= 5 && v.every((item) => between(10, 3600)(item));
const isString: Check = (v) => typeof v === "string";
const isStrings: Check = (v) =>
  Array.isArray(v) && v.every((item) => typeof item === "string" && item.trim() !== "");

// Chave desconhecida é erro: um "store_window_title" digitado errado não pode passar calado.
const SCHEMA: Record<string, Record<string, [keyof never, Check, string]>> = {
  general: {
    enabled: ["enabled", isBool, "true ou false"],
    interval_seconds: ["intervalSeconds", between(60, 3600), "um inteiro de 60 a 3600"],
    pre_capture_warning_seconds: [
      "preCaptureWarningSeconds",
      between(5, 60),
      "um inteiro de 5 a 60",
    ],
    allow_pause: ["allowPause", isBool, "true ou false"],
  },
  idle: {
    enabled: ["enabled", isBool, "true ou false"],
    idle_after_seconds: ["idleAfterSeconds", between(30, 3600), "um inteiro de 30 a 3600"],
    track_media: ["trackMedia", isBool, "true ou false"],
  },
  resource_guard: {
    enabled: ["enabled", isBool, "true ou false"],
    max_cpu_percent: ["maxCpuPercent", between(1, 100), "um inteiro de 1 a 100"],
    cpu_high_duration_seconds: ["cpuHighDurationSeconds", between(1, 120), "um inteiro de 1 a 120"],
    min_available_memory_mb: ["minAvailableMemoryMb", between(0, 1e6), "um inteiro em MB"],
    llm_timeout_seconds: ["llmTimeoutSeconds", between(1, 300), "um inteiro de 1 a 300"],
  },
  analysis: {
    rule_based_enabled: ["ruleBasedEnabled", isBool, "true ou false"],
    ollama_enabled: ["ollamaEnabled", isBool, "true ou false"],
    ollama_model: ["ollamaModel", isString, "um texto"],
    ollama_url: ["ollamaUrl", isLoopback, "um endereço local, como http://127.0.0.1:11434"],
    ollama_num_gpu: ["ollamaNumGpu", between(0, 99), "um inteiro de 0 a 99"],
    ollama_gpu_max_watts: ["ollamaGpuMaxWatts", between(30, 145), "um inteiro de 30 a 145"],
  },
  alerts: {
    enabled: ["enabled", isBool, "true ou false"],
    entertainment_minutes: ["entertainmentMinutes", between(1, 60), "um inteiro de 1 a 60"],
    cooldown_minutes: ["cooldownMinutes", between(0, 1440), "um inteiro de 0 a 1440"],
  },
  consequences: {
    enabled: ["enabled", isBool, "true ou false"],
    recheck_minutes: ["recheckMinutes", between(1, 60), "um inteiro de 1 a 60"],
    penalty_seconds: [
      "penaltySeconds",
      isSeconds,
      "até 5 inteiros de 10 a 3600 (lista vazia = só preto e branco)",
    ],
  },
  capture: {
    enabled: ["enabled", isBool, "true ou false"],
    study_keywords: ["studyKeywords", isStrings, "uma lista de textos não vazios"],
    skip_title_keywords: ["skipTitleKeywords", isStrings, "uma lista de textos não vazios"],
    send_text_to_llm: ["sendTextToLlm", isBool, "true ou false"],
  },
  storage: {
    retention_days: ["retentionDays", isDays, "um inteiro de 1 a 365"],
    store_window_titles: ["storeWindowTitles", isBool, "true ou false"],
    store_site_labels: ["storeSiteLabels", isBool, "true ou false"],
    store_media_titles: ["storeMediaTitles", isBool, "true ou false"],
  },
  media: {
    enabled: ["enabled", isBool, "true ou false"],
    players: ["players", isStrings, "uma lista de textos não vazios"],
  },
  "media.classification": {
    phonk_keywords: ["phonkKeywords", isStrings, "uma lista de textos não vazios"],
    phonk_artists: ["phonkArtists", isStrings, "uma lista de textos não vazios"],
    phonk_tracks: ["phonkTracks", isStrings, "uma lista de textos não vazios"],
    phonk_is_focus_risk: ["phonkIsFocusRisk", isBool, "true ou false"],
    require_non_work_context_for_alert: ["requireNonWorkContextForAlert", isBool, "true ou false"],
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
  const config = structuredClone(DEFAULTS);
  for (const [section, values] of Object.entries(raw)) {
    if (section === "media" && isTable(values) && "classification" in values) {
      const { classification, ...rest } = values;
      apply(config.media, "media", rest);
      apply(config.media.classification, "media.classification", classification);
    } else if (section === "categories") {
      applyCategories(config, values);
    } else {
      // No arquivo a seção é resource_guard; no código, resourceGuard.
      const name = section === "resource_guard" ? "resourceGuard" : section;
      apply(config[name as keyof Config], section, values);
    }
  }
  return config;
}

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Chaves livres (nomes de app ou site); só o valor é validado.
function applyCategories(config: Config, values: unknown): void {
  if (!isTable(values)) throw new ConfigError("[categories] precisa ser uma tabela");
  for (const [key, value] of Object.entries(values)) {
    if (!CATEGORIES.includes(value as Category)) {
      throw new ConfigError(`categories.${key} deve ser um de: ${CATEGORIES.join(", ")}`);
    }
    config.categories = { ...config.categories, [key.toLowerCase()]: value as Category };
  }
}

function apply(target: object, section: string, values: unknown): void {
  const fields = Object.hasOwn(SCHEMA, section) ? SCHEMA[section] : undefined;
  if (!fields || !isTable(values)) throw new ConfigError(`Seção desconhecida: [${section}]`);
  for (const [key, value] of Object.entries(values)) {
    const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (!field) throw new ConfigError(`Chave desconhecida: ${section}.${key}`);
    const [name, check, expected] = field;
    if (!check(value)) throw new ConfigError(`${section}.${key} deve ser ${expected}`);
    (target as Record<string, unknown>)[name as string] = value;
  }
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
