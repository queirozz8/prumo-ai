import { execFile } from "node:child_process";
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Caminho a partir de dist/src/capture/: o auxiliar fica na raiz do projeto.
const HELPER = fileURLToPath(new URL("../../../helpers/portal_frame.py", import.meta.url));

export const tokenPath = (dataDir: string): string => join(dataDir, "portal-token");

export type Grab = { png: Buffer } | { error: string };

const ERRORS: Record<number, string> = {
  2: "captura sem autorização (pnpm autorizar-captura)",
  3: "a permissão não foi guardada: marque 'Remember this choice for future requests'",
};

export function grabFrame(tokenFile: string, authorize = false): Promise<Grab> {
  return new Promise((resolve) => {
    // O portal guarda a permissão por aplicativo, e o nome vem da unidade do systemd. Sem uma
    // unidade própria, autorizar pelo terminal não valeria para o coletor ligado pelo Hyprland.
    const unit = `app-focussupervisor-${randomInt(1_000_000_000)}.scope`;
    execFile(
      "systemd-run",
      [
        ...["--user", "--scope", "--quiet", "--collect", `--unit=${unit}`],
        ...["python3", "-I", HELPER, tokenFile],
        ...(authorize ? ["--authorize"] : []),
      ],
      {
        encoding: "buffer",
        maxBuffer: 32 * 1024 * 1024,
        timeout: authorize ? 450_000 : 40_000,
      },
      (error, stdout) => {
        if (!error) resolve({ png: stdout });
        else resolve({ error: ERRORS[Number(error.code)] ?? "a captura falhou" });
      },
    );
  });
}

// OCR local, um núcleo só e com prioridade baixa. A imagem entra pela entrada padrão.
export function readText(png: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "nice",
      ["-n", "15", "tesseract", "stdin", "stdout", "-l", "por+eng"],
      {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, OMP_THREAD_LIMIT: "1" },
      },
      // A mensagem não repete a saída: ela é o conteúdo da tela.
      (error, stdout) => (error ? reject(new Error("o OCR falhou")) : resolve(stdout)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(png);
  });
}
