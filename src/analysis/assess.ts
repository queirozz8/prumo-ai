import type { Config } from "../config/config.js";
import type { MediaSegment, Segment } from "../storage/db.js";
import { CATEGORY_NAMES, type Category, categorize, SURE_LEISURE, subject } from "./categories.js";
import { formatDuration, overlapMs } from "./summary.js";

export type Confidence = "low" | "medium" | "high";

export interface Observation {
  signal: "entertainment" | "phonk" | "switching" | "development" | "insufficient_data";
  evidence: string;
  confidence: Confidence;
}

export interface Assessment {
  windowMs: number;
  trackedMs: number;
  categoriesMs: Partial<Record<Category, number>>;
  subjects: Array<{ name: string; category: Category; ms: number }>;
  media: { playingMs: number; phonkMs: number };
  observations: Observation[];
  alert: { title: string; body: string } | null;
  // Tempo em lazer sem discussão (jogo, vídeos curtos, séries).
  sureMs: number;
  // O veredito depende do que está na tela: é o caso em que a LLM decide.
  judge: boolean;
}

const MINUTE = 60_000;
const MIN_DATA_MS = 2 * MINUTE;
const MIXED_MS = 2 * MINUTE;
const PHONK_MS = MINUTE;
const CONTEXT_MS = MINUTE;
const SWITCHES = 5;
const WORK: Category[] = ["development", "study", "documentation"];

export function assess(
  segments: Segment[],
  media: MediaSegment[],
  nowMs: number,
  windowMs: number,
  config: Config,
): Assessment {
  const categoriesMs: Partial<Record<Category, number>> = {};
  const subjects = new Map<string, { name: string; category: Category; ms: number }>();
  let trackedMs = 0;
  let switches = 0;
  let previous: Category | undefined;
  for (const segment of segments) {
    const ms = overlapMs(segment, nowMs, windowMs);
    if (ms === 0) continue;
    const name = subject(segment.appClass, segment.title);
    const category = categorize(name, config.categories);
    categoriesMs[category] = (categoriesMs[category] ?? 0) + ms;
    const entry = subjects.get(name) ?? { name, category, ms: 0 };
    entry.ms += ms;
    subjects.set(name, entry);
    trackedMs += ms;
    if (category === "entertainment" && previous !== "entertainment") switches++;
    previous = category;
  }

  let playingMs = 0;
  let phonkMs = 0;
  let phonkConfidence: Confidence = "low";
  for (const segment of media) {
    const ms = segment.status === "Playing" ? overlapMs(segment, nowMs, windowMs) : 0;
    playingMs += ms;
    if (ms > 0 && segment.label === "phonk") {
      phonkMs += ms;
      phonkConfidence = segment.confidence;
    }
  }

  const sorted = [...subjects.values()].sort((a, b) => b.ms - a.ms);
  const entertainmentMs = categoriesMs.entertainment ?? 0;
  const workMs = WORK.reduce((sum, category) => sum + (categoriesMs[category] ?? 0), 0);
  const observations: Observation[] = [];
  const result = {
    windowMs,
    trackedMs,
    categoriesMs,
    subjects: sorted,
    media: { playingMs, phonkMs },
    observations,
  };

  if (trackedMs < MIN_DATA_MS) {
    observations.push({
      signal: "insufficient_data",
      evidence: "Não há dados suficientes para classificar este intervalo.",
      confidence: "high",
    });
    return { ...result, alert: null, sureMs: 0, judge: false };
  }

  const leisure = sorted.filter((item) => item.category === "entertainment");
  const overLimit = entertainmentMs >= config.alerts.entertainmentMinutes * MINUTE;
  if (entertainmentMs >= MINUTE) {
    observations.push({
      signal: "entertainment",
      evidence: leisure
        .map((item) => `${item.name} ficou em primeiro plano por ${formatDuration(item.ms)}`)
        .join("; "),
      confidence: "low", // o nome do site não diz o que estava sendo visto
    });
  }
  if (workMs >= MIXED_MS) {
    observations.push({
      signal: "development",
      evidence: `Apps de ${CATEGORY_NAMES.development}, estudo ou documentação em primeiro plano por ${formatDuration(workMs)}`,
      confidence: "low",
    });
  }
  if (switches >= SWITCHES) {
    observations.push({
      signal: "switching",
      evidence: `Voltou ${switches} vezes para entretenimento`,
      confidence: "medium",
    });
  }

  const { phonkIsFocusRisk, requireNonWorkContextForAlert } = config.media.classification;
  const hasContext = !requireNonWorkContextForAlert || entertainmentMs >= CONTEXT_MS;
  const phonkSignal = phonkIsFocusRisk && phonkMs >= PHONK_MS && hasContext;
  if (phonkSignal) {
    observations.push({
      signal: "phonk",
      evidence: `Tocou faixa marcada como phonk por ${formatDuration(phonkMs)}`,
      confidence: phonkConfidence,
    });
  }

  // Música sozinha só alerta se o usuário desligar a exigência de outro contexto.
  const alerting = overLimit || (phonkSignal && (entertainmentMs >= CONTEXT_MS || !hasContext));
  const alone = phonkSignal && !requireNonWorkContextForAlert;
  const alert =
    alerting || alone
      ? distractionAlert(
          windowMs,
          observations.filter((item) => item.signal !== "development").map((item) => item.evidence),
        )
      : null;

  const sureMs = leisure
    .filter((item) => SURE_LEISURE.has(item.name.toLowerCase()))
    .reduce((sum, item) => sum + item.ms, 0);
  // Site ou app desconhecido também vai para a LLM: pode ser lazer fora da lista.
  const limit = config.alerts.entertainmentMinutes * MINUTE;
  const judge = sureMs < limit && entertainmentMs + (categoriesMs.unknown ?? 0) >= limit;

  return { ...result, alert, sureMs, judge };
}

export function distractionAlert(windowMs: number, evidence: string[]) {
  return {
    title: "PARA. Isso é procrastinação",
    body: `Nos últimos ${Math.round(windowMs / MINUTE)} minutos: ${evidence.join(". ")}. Volte para o que você ia fazer.`,
  };
}

// Para quando as regras não alertariam, mas a LLM viu lazer (site fora da lista).
export function topSubjects(assessment: Assessment): string[] {
  return assessment.subjects
    .filter((item) => item.category === "entertainment" || item.category === "unknown")
    .slice(0, 3)
    .map((item) => `${item.name} ficou em primeiro plano por ${formatDuration(item.ms)}`);
}

export function formatAssessment(assessment: Assessment): string {
  const lines = [`Análise dos últimos ${Math.round(assessment.windowMs / MINUTE)} minutos`, ""];
  for (const [category, ms] of Object.entries(assessment.categoriesMs)) {
    lines.push(`  ${CATEGORY_NAMES[category as Category].padEnd(24)} ${formatDuration(ms)}`);
  }
  if (assessment.media.playingMs > 0) {
    lines.push(`  ${"música tocando".padEnd(24)} ${formatDuration(assessment.media.playingMs)}`);
  }
  lines.push("");
  if (assessment.observations.length === 0) lines.push("Nada a destacar.");
  const levels = { low: "baixa", medium: "média", high: "alta" };
  for (const { evidence, confidence } of assessment.observations) {
    lines.push(`- ${evidence} (confiança ${levels[confidence]})`);
  }
  return lines.join("\n");
}
