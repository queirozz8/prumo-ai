import { execFile, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const SHADER = fileURLToPath(new URL("../../../shaders/grayscale.frag", import.meta.url));
const SUBMAP = "focus-penalty";
const CLASS = "focus-penalty";

// O que a escada faz com a tela. Separado para os testes não mexerem no monitor de verdade.
export interface Effects {
  grayscale(on: boolean): Promise<void>;
  // Tela cheia com contagem e teclado sem efeito por `seconds` segundos.
  penalty(seconds: number): Promise<void>;
  // Devolve cor e teclado (sobra de uma queda do coletor).
  release(): Promise<void>;
}

const countdown = (seconds: number): string =>
  [
    "printf '\\033[?25l'",
    `i=${Math.trunc(seconds)}`,
    'while [ "$i" -gt 0 ]; do clear',
    `printf '\\n\\n   CASTIGO DE FOCO\\n\\n   %d:%02d\\n\\n   Volte para o que importa quando acabar.\\n' $((i/60)) $((i%60))`,
    "sleep 1; i=$((i-1)); done",
  ].join("; ");

export function systemEffects(signature?: string): Effects {
  const env = signature ? { ...process.env, HYPRLAND_INSTANCE_SIGNATURE: signature } : process.env;
  const hypr = (...args: string[]) => run("hyprctl", args, { env, timeout: 3000 });
  const detached = (command: string, args: string[]) =>
    spawn(command, args, { detached: true, stdio: "ignore", env }).unref();

  const grayscale = async (on: boolean) => {
    // Só muda a opção em memória do Hyprland: nenhum arquivo de configuração é tocado.
    const { stdout } = await hypr("keyword", "decoration:screen_shader", on ? SHADER : "");
    if (stdout.trim() !== "ok") throw new Error(`o Hyprland recusou o filtro: ${stdout.trim()}`);
  };
  const windowOpen = async () => {
    const { stdout } = await hypr("clients", "-j");
    return (JSON.parse(stdout) as Array<{ class: string }>).some((c) => c.class === CLASS);
  };

  return {
    grayscale,
    async penalty(seconds) {
      if (!Number.isInteger(seconds) || seconds < 10 || seconds > 3600) {
        throw new Error("castigo fora de 10 a 3600 segundos");
      }
      detached("kitty", [
        "--class",
        CLASS,
        "--start-as=fullscreen",
        "-o",
        "font_size=32",
        "-o",
        "confirm_os_window_close=0",
        "sh",
        "-c",
        countdown(seconds),
      ]);
      // Sem a janela não há castigo: o teclado só é engolido com algo na tela para explicar.
      let shown = false;
      for (let tries = 0; tries < 15 && !shown; tries++) {
        await sleep(200);
        shown = await windowOpen().catch(() => false);
      }
      if (!shown) throw new Error("a janela do castigo não abriu");
      // Atalhos só em memória: dentro do submap, qualquer tecla cai num atalho que não faz nada.
      await hypr(
        "--batch",
        `keyword submap ${SUBMAP} ; keyword bind ,catchall,submap,${SUBMAP} ; keyword submap reset`,
      );
      // A saída não depende do coletor: este processo sobrevive a ele e devolve o teclado no prazo.
      detached("sh", [
        "-c",
        `sleep ${seconds}; hyprctl dispatch submap reset; sleep 5; hyprctl dispatch submap reset`,
      ]);
      await hypr("dispatch", "submap", SUBMAP);
    },
    async release() {
      await Promise.allSettled([grayscale(false), hypr("dispatch", "submap", "reset")]);
    },
  };
}
