import { type Assessment, assess, distractionAlert, topSubjects } from "../analysis/assess.js";
import { looksLikeStudy, type ScreenReader } from "../capture/screen.js";
import type { Config } from "../config/config.js";
import { askOllama, type SupervisorAssessment } from "../llm/ollama.js";
import type { Notifier } from "../notifications/notifier.js";
import { checkResources, type GuardResult } from "../resource-guard/guard.js";
import type { SessionState } from "../session/session.js";
import type { ActivityStore, RunStatus } from "../storage/db.js";

export interface AnalyzerOptions {
  config: Config;
  store: ActivityStore;
  notifier: Notifier;
  state: () => SessionState;
  log?: (message: string) => void;
  guard?: () => Promise<GuardResult>;
  // Só existe com capture.enabled.
  screen?: ScreenReader;
}

const SKIPPED: Record<Exclude<SessionState, "active">, RunStatus> = {
  idle: "skipped_idle",
  locked: "skipped_idle",
  suspended: "skipped_idle",
  paused_by_user: "skipped_paused",
};

export class Analyzer {
  private running = false;
  private lastAlert = Number.NEGATIVE_INFINITY;
  private lastAlertId = 0;

  constructor(private readonly options: AnalyzerOptions) {}

  async run(now = Date.now()): Promise<void> {
    // Uma análise por vez, e ciclo perdido não é reposto.
    if (this.running) return;
    this.running = true;
    try {
      await this.cycle(now);
    } catch (error) {
      this.options.log?.(`análise falhou: ${(error as Error).message}`);
      try {
        this.options.store.addRun({
          startedAt: now,
          endedAt: Date.now(),
          status: "failed",
          reason: (error as Error).message,
        });
      } catch {
        // banco já fechado: o log acima basta
      }
    } finally {
      this.running = false;
    }
  }

  private async cycle(now: number): Promise<void> {
    const { config, store, notifier, state, log = () => {} } = this.options;
    const current = state();
    if (current !== "active") {
      store.addRun({
        startedAt: now,
        endedAt: now,
        status: SKIPPED[current],
        reason: current,
      });
      return;
    }
    const windowMs = config.general.intervalSeconds * 1000;
    const from = now - windowMs;
    const assessment = assess(store.since(from), store.mediaSince(from), now, windowMs, config);
    const cooldown = config.alerts.cooldownMinutes * 60_000;
    // Fora do intervalo entre alertas não há o que decidir, nem por que ler a tela.
    const canAlert = config.alerts.enabled && now - this.lastAlert >= cooldown;
    const sure = assessment.sureMs >= config.alerts.entertainmentMinutes * 60_000;
    const askModel = assessment.judge && this.modelEnabled() && config.capture.sendTextToLlm;
    const reasons: string[] = [];

    // Tela e modelo: só quando o veredito depende deles, e só com o PC folgado.
    let screenText = "";
    let titles: string[] = [];
    if (canAlert && !sure && this.options.screen && (assessment.alert !== null || askModel)) {
      const { guard = () => checkResources(config.resourceGuard) } = this.options;
      const resources = await guard();
      if (!resources.ok) reasons.push(`extras pulados: ${resources.reason}`);
      else if (state() === "active") {
        const screen = await this.options.screen();
        if ("text" in screen) ({ text: screenText, titles } = screen);
        else reasons.push(screen.skipped);
      }
    }
    // Com a tela lida, a LLM decide. Sem ela, valem as regras.
    let verdict: SupervisorAssessment | null = null;
    if (askModel && (screenText.trim() || titles.length > 0)) {
      const answer = await this.llm(assessment, screenText, titles);
      verdict = answer.verdict;
      if (answer.reason) reasons.push(answer.reason);
    }
    // O usuário pode ter pausado (ou parado o coletor) enquanto isso.
    if (state() !== "active") return;

    const study = !verdict && !sure && looksLikeStudy(screenText, config.capture.studyKeywords);
    if (study && assessment.alert) reasons.push("alerta suspenso: a tela parece estudo");
    const distracted = verdict ? verdict.category === "lazer" : assessment.alert !== null && !study;
    let alerted = false;
    if (distracted && canAlert) {
      const alert = verdict
        ? distractionAlert(windowMs, [...topSubjects(assessment), "A IA olhou a tela e viu lazer"])
        : assessment.alert;
      try {
        if (alert) {
          this.lastAlertId = await notifier.show({
            ...alert,
            critical: true,
            replaces: this.lastAlertId,
          });
          this.lastAlert = now;
          alerted = true;
        }
      } catch {
        log("não consegui mostrar o alerta");
      }
    }
    store.addRun({
      startedAt: now,
      endedAt: Date.now(),
      status: "completed",
      reason: reasons.join("; ") || null,
      // Só a categoria é gravada: a descrição pode repetir o título da aba.
      summary: verdict
        ? `IA: ${verdict.category}`
        : assessment.observations.map((item) => item.evidence).join("; "),
      llmUsed: verdict !== null,
      alerted,
    });
    log(`análise feita${alerted ? " (com alerta)" : ""}`);
  }

  private modelEnabled(): boolean {
    const { ollamaEnabled, ollamaModel } = this.options.config.analysis;
    return ollamaEnabled && ollamaModel !== "";
  }

  // Qualquer problema com o modelo cai nas regras.
  private async llm(
    assessment: Assessment,
    screenText: string,
    titles: string[],
  ): Promise<{ verdict: SupervisorAssessment | null; reason: string | null }> {
    const { config } = this.options;
    const { ollamaModel, ollamaUrl, ollamaNumGpu, ollamaGpuMaxWatts } = config.analysis;
    try {
      const verdict = await askOllama(
        {
          url: ollamaUrl,
          model: ollamaModel,
          numGpu: ollamaNumGpu,
          gpuMaxWatts: ollamaGpuMaxWatts,
          timeoutSeconds: config.resourceGuard.llmTimeoutSeconds,
        },
        assessment,
        screenText,
        titles,
      );
      return { verdict, reason: null };
    } catch (error) {
      return { verdict: null, reason: `modelo falhou: ${(error as Error).message}` };
    }
  }
}
