// Reduz o título de uma aba a um rótulo de uma lista fixa. O título em si não é gravado.

const BROWSERS =
  /^(helium|chromium|google-chrome|brave-browser|firefox|org\.mozilla\.firefox|zen|zen-browser|librewolf|vivaldi.*|microsoft-edge)$/i;

const BROWSER_NAMES =
  /^(helium|chromium|google chrome|brave|mozilla firefox|firefox|zen browser|librewolf|vivaldi|microsoft edge)$/i;

const SITES: Record<string, string[]> = {
  "YouTube Music": ["youtube music"],
  YouTube: ["youtube"],
  GitHub: ["github"],
  "Stack Overflow": ["stack overflow"],
  MDN: ["mdn"],
  ChatGPT: ["chatgpt"],
  Claude: ["claude"],
  Gemini: ["gemini", "google gemini"],
  Gmail: ["gmail"],
  "Google Docs": ["google docs", "documentos google"],
  "Google Sheets": ["google sheets", "planilhas google"],
  "Google Drive": ["google drive"],
  WhatsApp: ["whatsapp"],
  Discord: ["discord"],
  Instagram: ["instagram", "instagram photos and videos", "fotos e vídeos do instagram"],
  TikTok: ["tiktok"],
  X: ["x"],
  Reddit: ["reddit"],
  Twitch: ["twitch"],
  Netflix: ["netflix"],
  "Prime Video": ["prime video"],
  LinkedIn: ["linkedin"],
  Vercel: ["vercel"],
  Supabase: ["supabase"],
  n8n: ["n8n"],
  TickTick: ["ticktick"],
  Figma: ["figma"],
};

const LABELS = new Map(
  Object.entries(SITES).flatMap(([label, names]) => names.map((name) => [name, label] as const)),
);

const SEPARATORS = / [-–—|·•/:] /;

const labelOf = (segment: string): string | null => {
  if (/^r\/\w+$/i.test(segment)) return "Reddit";
  return LABELS.get(segment.toLowerCase()) ?? null;
};

export function siteLabel(appClass: string, title: string): string | null {
  if (!BROWSERS.test(appClass)) return null;
  const segments = title
    .replace(/^\(\d+\+?\)\s*/, "")
    .split(SEPARATORS)
    .map((segment) => segment.trim())
    .filter(Boolean);
  if (BROWSER_NAMES.test(segments.at(-1) ?? "")) segments.pop();
  // Só o último ou o primeiro pedaço: "Como usar o YouTube - Stack Overflow" é Stack Overflow.
  return labelOf(segments.at(-1) ?? "") ?? labelOf(segments[0] ?? "");
}
