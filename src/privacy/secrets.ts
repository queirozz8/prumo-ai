// Heurística, não garantia: segredos em formato desconhecido passam.
const PATTERNS: Array<[string, RegExp]> = [
  ["chave privada", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["token OpenAI/Anthropic", /\bsk-[A-Za-z0-9_-]{16,}/],
  ["token do GitHub", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ["chave da AWS", /\bAKIA[0-9A-Z]{16}\b/],
  ["chave do Google", /\bAIza[0-9A-Za-z_-]{30,}/],
  ["token do Slack", /\bxox[abprs]-[0-9A-Za-z-]{10,}/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ["URL com senha", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
  [
    "variável secreta",
    /(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|SENHA)[A-Z0-9_]*\s*[=:]\s*\S{4,}/i,
  ],
  ["arquivo .env", /(?:^|[\s/])\.env(?:\.[a-z]+)?\b/i],
];

export function findSecret(text: string): string | null {
  return PATTERNS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
