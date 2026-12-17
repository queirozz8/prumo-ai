import type { Notifier } from "../notifications/notifier.js";
import type { Effects } from "./effects.js";

export type Check = {
  // evaded: a pessoa cancelou a leitura da tela, o que conta como fuga.
  result: "focus" | "lazer" | "evaded" | "unknown";
  reason?: string;
};

export interface EscalationOptions {
  effects: Effects;
  notifier: Notifier;
  recheck: () => Promise<Check>;
  recheckMs: number;
  // Duração de cada castigo, do primeiro ao último (repete o último). Vazio = só preto e branco.
  penaltySeconds: number[];
  log?: (message: string) => void;
}

// Sem conseguir conferir, o filtro não pode prender a pessoa para sempre.
const MAX_UNKNOWN = 3;
const BACK: Array<[string, string]> = [["back", "Já voltei"]];

// Escada: 1 = tela em preto e branco; 2 = castigo (tela cheia, teclado sem efeito) cada vez mais
// longo. A cada conferência da IA que ainda vê lazer (ou leitura cancelada), novo castigo.
// Só a IA vendo foco desfaz.
export class Escalation {
  level: 0 | 1 | 2 = 0;
  private alertId = 0;
  private busy = false;
  private closed = false;
  private unknowns = 0;
  private strikes = 0;
  private delayMs = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: EscalationOptions) {}

  get active(): boolean {
    return this.level > 0;
  }

  // alertId é o da notificação que já tem o botão "Já voltei".
  async begin(alertId: number): Promise<void> {
    if (this.active || this.closed) return;
    this.level = 1;
    this.unknowns = 0;
    this.strikes = 0;
    this.delayMs = this.options.recheckMs;
    this.alertId = alertId;
    await this.safely(() => this.options.effects.grayscale(true), "não consegui tirar a cor");
    this.arm();
  }

  onAction(id: number, action: string): void {
    if (action === "back" && id === this.alertId && this.active) void this.verify("botão");
  }

  async stop(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    this.level = 0;
    await this.safely(() => this.options.effects.grayscale(false), "não consegui devolver a cor");
  }

  private arm(): void {
    clearTimeout(this.timer);
    if (!this.active || this.closed) return;
    this.timer = setTimeout(() => void this.verify("tempo"), this.delayMs);
  }

  private async verify(source: "botão" | "tempo"): Promise<void> {
    if (this.busy || !this.active || this.closed) return;
    this.busy = true;
    clearTimeout(this.timer);
    this.delayMs = this.options.recheckMs;
    try {
      const { result, reason } = await this.options.recheck();
      this.options.log?.(`conferência (${source}): ${result}${reason ? ` (${reason})` : ""}`);
      if (result === "focus") {
        await this.release("Voltou ao foco. A cor voltou.");
      } else if (result === "unknown") {
        this.unknowns++;
        if (this.unknowns >= MAX_UNKNOWN) {
          await this.release("Não consegui conferir 3 vezes seguidas, então liberei a tela.");
        } else if (source === "botão") {
          await this.tell(
            "Não consegui conferir agora",
            `${reason ?? "sem motivo"}. Tente de novo.`,
          );
        }
      } else {
        this.unknowns = 0;
        await this.escalate(result);
      }
    } catch (error) {
      this.options.log?.(`conferência falhou: ${(error as Error).message}`);
    } finally {
      this.busy = false;
      this.arm();
    }
  }

  private async escalate(result: "lazer" | "evaded"): Promise<void> {
    const { effects, penaltySeconds } = this.options;
    this.level = 2;
    const seconds = penaltySeconds[Math.min(this.strikes, penaltySeconds.length - 1)];
    this.strikes++;
    const why =
      result === "evaded"
        ? "Você cancelou a leitura da tela, e isso conta como fuga."
        : "A IA olhou de novo e ainda vê lazer.";
    const next = `Volte ao foco e clique em "Já voltei".`;
    if (seconds === undefined) {
      await this.tell("Continua em preto e branco", `${why} ${next}`);
      return;
    }
    await this.tell(`Castigo de ${Math.round(seconds / 60)} min`, `${why} ${next}`);
    // Depois do castigo, um minuto para trocar de janela antes da próxima conferência.
    this.delayMs = seconds * 1000 + 60_000;
    await this.safely(() => effects.penalty(seconds), "não consegui aplicar o castigo");
  }

  private async release(message: string): Promise<void> {
    const { effects, notifier } = this.options;
    this.level = 0;
    this.unknowns = 0;
    await this.safely(() => effects.grayscale(false), "não consegui devolver a cor");
    await this.safely(() => notifier.close(this.alertId), "");
    await this.safely(
      async () => void (await notifier.show({ title: "Prumo AI", body: message })),
      "não consegui avisar",
    );
  }

  private async tell(title: string, body: string): Promise<void> {
    await this.safely(async () => {
      this.alertId = await this.options.notifier.show({
        title,
        body,
        actions: BACK,
        critical: true,
        replaces: this.alertId,
      });
    }, "não consegui avisar");
  }

  private async safely(action: () => Promise<unknown>, message: string): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (message) this.options.log?.(`${message}: ${(error as Error).message}`);
    }
  }
}
