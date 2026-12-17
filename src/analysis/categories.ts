import { siteLabel } from "../collectors/hyprland/sites.js";

export const CATEGORIES = [
  "development",
  "study",
  "documentation",
  "communication",
  "entertainment",
  "music",
  "unknown",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_NAMES: Record<Category, string> = {
  development: "desenvolvimento",
  study: "estudo",
  documentation: "documentação",
  communication: "comunicação",
  entertainment: "entretenimento",
  music: "música",
  unknown: "sem categoria",
};

// Chave: classe do aplicativo ou rótulo de site, sem diferenciar maiúsculas.
export const DEFAULT_CATEGORIES: Record<string, Category> = {
  code: "development",
  "code-oss": "development",
  cursor: "development",
  "dev.zed.zed": "development",
  zed: "development",
  kitty: "development",
  github: "development",
  supabase: "development",
  vercel: "development",
  n8n: "development",
  chatgpt: "development",
  claude: "development",
  gemini: "development",
  figma: "development",
  openbot: "development",
  "google docs": "study",
  "google sheets": "study",
  "google drive": "study",
  ticktick: "study",
  linkedin: "communication",
  obsidian: "study",
  "md.obsidian.obsidian": "study",
  "stack overflow": "documentation",
  mdn: "documentation",
  discord: "communication",
  whatsapp: "communication",
  gmail: "communication",
  youtube: "entertainment",
  tiktok: "entertainment",
  instagram: "entertainment",
  twitch: "entertainment",
  netflix: "entertainment",
  "prime video": "entertainment",
  reddit: "entertainment",
  x: "entertainment",
  jogo: "entertainment",
  spotify: "music",
  "youtube music": "music",
};

// Lazer sem discussão: não precisa ler a tela nem perguntar à LLM.
export const SURE_LEISURE = new Set([
  "jogo",
  "tiktok",
  "instagram",
  "twitch",
  "netflix",
  "prime video",
]);

const GAME = /^(steam_app_\d+|gamescope)$/i;

// O nome que aparece nos relatórios: o site, quando reconhecido, senão o aplicativo.
export function subject(appClass: string, title: string | null): string {
  if (GAME.test(appClass)) return "Jogo";
  return (title ? siteLabel(appClass, title) : null) ?? appClass;
}

export function categorize(name: string, categories: Record<string, Category>): Category {
  const key = name.toLowerCase();
  return Object.hasOwn(categories, key) ? (categories[key] as Category) : "unknown";
}
