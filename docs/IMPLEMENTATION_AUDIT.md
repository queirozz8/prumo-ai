# Auditoria do ambiente (Fase 0)

Feita em 16/12/2026, somente leitura. Nenhum pacote do sistema, configuração do Hyprland ou serviço foi alterado.

## Encontrado

| Item | Resultado |
|---|---|
| Sistema | Fedora 43, kernel 7.3.6, Hyprland 0.56.2 |
| Sockets IPC | `.socket.sock` e `.socket2.sock` presentes e acessíveis pelo usuário |
| Node / pnpm | 22.22.2 / 11.21.0 |
| Rust | não instalado |
| Memória | 15,9 GB; ~7,2 GB disponíveis; swap zram 6,9 de 7,8 GB em uso |
| Disco | 27 GB livres (89% usado) |
| PipeWire | `pipewire`, `pipewire-pulse`, `wireplumber` ativos |
| Portais | `xdg-desktop-portal` + `-hyprland` + `-gtk` ativos; ScreenCast versão 5, tipos de fonte 7 (monitor, janela, virtual) |
| Notificações | SwayNotificationCenter 0.12.6, com suporte a botões (`actions`) |
| Inatividade | `hypridle` rodando; só bloqueia a tela após 600 s; respeita inibidores (`ignore_dbus_inhibit = false`) |
| MPRIS | `playerctl` presente. Visível: Helium (Chromium), pausado, com título, artista e álbum; sem gênero |
| Spotify | instalado via Flatpak, fechado durante a auditoria: **não testado** |
| GPU | RX 580 reconhecida pelo RADV (Mesa 25.3.6) |
| Ollama | 0.40.22, com backend Vulkan presente; não está rodando, sem serviço systemd, **nenhum modelo encontrado** |
| Ausentes | `tesseract` (OCR) |

Comandos usados: `cat /etc/fedora-release`, `uname -r`, `hyprctl version`, `hyprctl -j activewindow` (só os nomes dos campos),
`systemctl --user list-units`, `busctl --user` (portal, notificações, MPRIS), `playerctl` (estado e nomes dos metadados),
`ollama --version`, busca de manifestos e `.gguf`, `vulkaninfo --summary`, `free -m`, `df -h`, `swapon --show`,
`loginctl show-session` e leitura de `hypridle.conf`.

## Perguntas da seção 16

1. **Backend do portal:** `xdg-desktop-portal-hyprland`.
2. **ScreenCast:** interface presente (v5). Confiabilidade **não testada** (exige diálogo interativo).
3. **Um frame a cada 10 min:** **não testado**, fica para a Fase 5. `grim` existe e é mais simples, mas não passa pelo portal, o que contraria a regra da especificação.
4. **Idle e bloqueio sem privilégio:** candidatos: um segundo `hypridle -c` com config própria, e observar o `hyprlock`. **Não testados**; o `LockedHint` do logind não é confiável sem teste.
5. **Players MPRIS:** só o Helium no momento.
6. **Metadados no navegador:** o Helium publica título, artista e álbum. Firefox estava fechado.
7. **Ferramentas:** há `playerctl`, `hypridle`, `vulkaninfo` e Ollama; falta `tesseract`.
8. **RADV:** sim.
9. **Vulkan no Ollama:** **não testado** (sem modelo).
10. **TypeScript ou Rust:** TypeScript. Para MPRIS, um único `playerctl --follow` persistente (orientado a eventos) evita biblioteca D-Bus. Portal/PipeWire se decide na Fase 5.

## Riscos

- **Fonte do PC:** inferência na RX 580 gera pico de consumo, e essa máquina já desligou por isso. Na Fase 7, começar **somente em CPU** (`num_gpu: 0`).
- **Memória:** com o swap quase cheio, carregar um modelo pode travar o trabalho. O `ResourceGuard` é obrigatório antes de qualquer chamada.
- **pnpm:** existe `~/pnpm-workspace.yaml`. Um `pnpm add` em pasta sem workspace próprio atua no projeto da home. Este projeto tem o seu `pnpm-workspace.yaml` para isolar.

## Medição da Fase 1 (16/12/2026)

Coletor ligado por ~30 min: 65 MB de RSS (pico 67 MB), 0,23 s de CPU no total, nenhum subprocesso e nenhum erro.
Houve **uma só janela em foco** no período, então a troca de janelas ainda não foi exercitada ao vivo (só nos testes).

## Fase 2 (16/12/2026)

- Testado com o `playerctl` real e um player MPRIS de teste em D-Bus isolado: `Playing`, `Paused`, `Stopped`,
  faixa com "phonk", metadados vazios e encerramento dos processos.
- **Spotify real: ainda não testado** (estava fechado).

## Fases 3, 4, 6 e 7 (16/12/2026)

- `j/locked` existe no Hyprland instalado; `ext-idle-notify-v1` respondeu no compositor real.
- `ResourceGuard` medido no PC: liberou em 5 s (6,4 GB livres).
- Aviso de 5 s exibido no SwayNC; cancelar e pausar testados com servidor de notificações isolado.
- `notify-send` falha neste sistema (`undefined symbol`); o projeto usa `gdbus`.
- `tesseract` continua ausente e não há modelo do Ollama.
- Detalhes por fase em `PHASES.md`.

