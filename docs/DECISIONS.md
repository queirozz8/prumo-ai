# Decisões

| Decisão | Motivo |
|---|---|
| Um pacote só, sem `apps/` e `packages/` | há um único processo; separar quando existir a interface |
| `node:sqlite` | já vem no Node 22; nada nativo para compilar |
| `smol-toml` (única dependência de execução) | o Node não lê TOML; pacote pequeno e sem dependências |
| Validação da config à mão | poucas chaves; chave desconhecida é erro |
| `typescript`, `@biomejs/biome`, `@types/node` | tipos e lint, só em desenvolvimento |
| Socket de controle em `$XDG_RUNTIME_DIR` | dá `status` e `parar`, e impede duas instâncias contando em dobro |
| Títulos desligados por padrão | seção 11.2 da especificação |
| Suspensão detectada por relógio de parede x monotônico | tempo dormindo não conta como uso |
| Sem serviço systemd | a especificação não permite início automático nesta fase |
| Música por `playerctl --follow` | já instalado; bloqueia e só fala quando muda, sem polling nem biblioteca D-Bus |
| Dois seguidores por player (estado e faixa) | o de metadados fica vazio sem faixa, mesmo tocando |
| Só o Spotify por padrão | o MPRIS do navegador exporia títulos de vídeos |
| Sem `phonk_playlists` | o Spotify não publica a playlist por MPRIS |
| Rótulo de site em vez de título | escolha de uso, 16/12/2026; lista fixa, casada no primeiro ou último trecho do título |
| Inatividade por `ext-idle-notify-v1`, cliente próprio de ~100 linhas | não mexe no `hypridle.conf`, não lê `/dev/input`, respeita quem inibe a tela |
| Bloqueio por `j/locked` do Hyprland, a cada 5 s | o `LockedHint` do logind depende do bloqueador avisar |
| Avisos por `gdbus` | o `notify-send` deste sistema quebra (`undefined symbol`) e o `gdbus` permite ler os botões |
| Aviso bloqueado com "não perturbe" ou sem `swaync-client` | aviso que não aparece não é consentimento |
| YouTube, TikTok, Instagram, Twitch, Netflix e Prime Video como entretenimento | padrão editável em `[categories]`; confiança sempre baixa |
| Ollama só em endereço local, sem modelos `cloud` | nada sai do PC |
| `num_gpu = 0` por padrão; GPU só se pedida e com o limite em até 90 W | a fonte não aguenta pico de GPU; antes do CoreCtrl aplicar o perfil, o limite é o de fábrica |
| Captura só quando o veredito depende da tela | menos avisos e menos imagens da tela |
| A LLM decide YouTube, Reddit, X e desconhecidos; jogo, vídeos curtos e séries alertam direto | escolha de uso, 16/12/2026; o que é óbvio não precisa de modelo |
| Só o título da janela em foco vai à LLM, e só a categoria volta | com outros títulos ou com descrição livre o modelo pequeno errava muito mais |
| Alerta crítico, com som, que fica até o clique | preferência de uso |
| `qwen3:1.7b` em vez de um modelo maior | preferência de uso: consumir pouco |
| Auxiliar em Python para o portal ScreenCast | `python3-gobject` e `pipewiresrc` já instalados; sem Rust |
| Auxiliar numa unidade `app-focussupervisor-*.scope` | o portal guarda a permissão por aplicativo |
| Sem a LLM, tela de estudo segura o alerta, nunca cria um | OCR é ruidoso demais para acusar alguém |
| Fase 8 (Tauri) não começada | a especificação pede as fases anteriores estáveis; a barra já mostra estado e pausa |

