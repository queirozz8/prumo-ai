# Fases 3 a 8

Para cada fase: escopo, arquivos, dependências, risco de privacidade e medição (seção 17 da especificação).

| Fase | Estado | Arquivos | Dependência nova | Risco de privacidade | Como medir |
|---|---|---|---|---|---|
| 3 inatividade e ResourceGuard | feita | `src/session/`, `src/resource-guard/` | nenhuma | guarda horários de ausência, 7 dias | RSS e CPU do processo |
| 4 aviso e Privacy Guard | feita, sem captura para proteger | `src/privacy/`, `src/notifications/` | nenhuma (`gdbus` já instalado) | o texto do aviso não leva títulos | `pnpm testar-aviso` |
| 5 captura e OCR | feita, tela autorizada | `src/capture/`, `helpers/portal_frame.py` | `tesseract` 5.5 (instalado) | o maior: vê a tela inteira | tempo e CPU por captura |
| 6 regras, alertas e relatório | feita | `src/analysis/`, `src/scheduler/` | nenhuma | o alerta cita nomes de sites | `pnpm analisar` |
| 7 Ollama | feita, ligada com `qwen3:1.7b` | `src/llm/` | um modelo local | título em foco e trecho da tela, só para 127.0.0.1, sem gravar | RAM e `ollama ps` antes e depois |
| 8 interface Tauri | não começada (opcional) | - | Rust e Tauri | - | - |

## Medições neste PC (16/12/2026)

- Coletor: menos de 1 s de CPU em 35 min; cerca de 80 MB com os dois `playerctl`.
- Servidor do Ollama parado: cerca de 40 MB.
- Consulta ao `qwen3:1.7b` em CPU: 27 a 36 s, pico de 1,7 GB, nada carregado depois.
- A mesma consulta na RX 580 (Vulkan): cerca de 4 s, 65 W de pico, 1,4 GB de VRAM.
- Captura com OCR: 8,8 s, sendo 5 s de aviso; 3,2 s de CPU, pico de 160 MB.

## Critérios de aceite ainda não provados no PC real

- Suspender a máquina com o coletor ligado (bloqueio de tela já reconhecido no PC real).
- Cancelar o aviso clicando nele (testado com um servidor de notificações de mentira).
- Spotify de verdade (Fase 2).
- Início automático num login novo (os mesmos scripts foram testados pelo `hyprctl dispatch exec`).
