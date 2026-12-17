import { setTimeout as sleep } from "node:timers/promises";
import type { NotificationEvent, Notifier } from "../notifications/notifier.js";

export type WarningResult = "proceed" | "cancelled" | "paused" | "unavailable";

// Aviso com contagem regressiva. Qualquer falha ou dúvida impede a captura.
export async function warnBeforeCapture(
  notifier: Notifier,
  seconds: number,
  body: string,
  wait: (ms: number) => Promise<unknown> = sleep,
  allowPause = true,
): Promise<WarningResult> {
  let id = 0;
  let result: WarningResult = "proceed";
  let stopListening: (() => void) | undefined;
  const handle = (event: NotificationEvent) => {
    if ("lost" in event) {
      if (result === "proceed") result = "unavailable";
    } else if (event.id !== id) {
      return;
    } else if ("action" in event) {
      if (event.action === "pause") result = "paused";
      else if (result !== "paused") result = "cancelled";
    } else if (event.closed === 2 && result === "proceed") {
      result = "cancelled"; // dispensado pelo usuário
    }
  };

  try {
    if (!(await notifier.visible())) return "unavailable";
    stopListening = await notifier.listen(handle);
    for (let left = seconds; left > 0 && result === "proceed"; left--) {
      id = await notifier.show({
        title: `Captura de tela em ${left} s`,
        body,
        actions: allowPause
          ? [
              ["cancel", "Cancelar esta captura"],
              ["pause", "Pausar monitoramento"],
            ]
          : [["cancel", "Cancelar esta captura"]],
        replaces: id,
        timeoutMs: (left + 2) * 1000,
      });
      await wait(1000);
    }
    return result;
  } catch {
    return "unavailable";
  } finally {
    stopListening?.();
    // O aviso não pode aparecer na própria captura.
    if (id) await notifier.close(id).catch(() => {});
  }
}
