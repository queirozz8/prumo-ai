<div align="center">

# Prumo AI

**Te põe de volta no prumo.**

Um supervisor de foco **100% local** para Hyprland. Uma IA pequena, rodando no seu próprio PC,
percebe quando você escorregou para o lazer e aperta o cerco até você voltar.

[![CI](https://github.com/queirozz8/prumo-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/queirozz8/prumo-ai/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licença-MIT-green.svg)](LICENSE)
![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-339933?logo=node.js&logoColor=white)
![Hyprland](https://img.shields.io/badge/Hyprland-Wayland-58E1FF)
![Sem nuvem](https://img.shields.io/badge/nuvem-nenhuma-blue)

</div>

> **English:** Prumo AI is a local-only focus supervisor for Hyprland (Linux). It tracks the focused app;
> when you drift into leisure it raises a critical alert, and a small local LLM (Ollama) judges ambiguous
> cases such as "is this YouTube video a lecture or gameplay?" after an on-screen warning. Optional
> consequences escalate from grayscale to a timed keyboard lockout. No cloud, no accounts, no telemetry.
> UI and docs are in Brazilian Portuguese. *Prumo* is Portuguese for plumb line: what keeps you straight.

> [!WARNING]
> Este programa **pode ler a sua tela** (desligado por padrão). Leia [Privacidade](#privacidade-e-segurança)
> antes de ligar. É um projeto pessoal, testado em uma única máquina: use por sua conta e risco.

## O que ele faz

- **Percebe o desvio:** acompanha o app em foco, sites conhecidos e música, sem registrar teclas nem títulos de abas.
- **Decide com IA local:** na dúvida (YouTube, Reddit, X, algo desconhecido), lê a tela **uma vez**, depois de um aviso de 5 s, e um modelo pequeno do Ollama responde só `estudo`, `trabalho` ou `lazer`.
- **Cobra de verdade:** alerta crítico que não some sozinho e, se você ligar, uma escada de consequências: tela em preto e branco, botão "Já voltei" que a IA confere, e castigo cronometrado.
- **Não depende da IA:** sem modelo, sem Ollama ou com o PC ocupado, valem regras fixas.
- **Cabe numa máquina modesta:** pensado para um i3 com RX 580, com o modelo saindo da memória depois de cada consulta.

```text
 10:42  YouTube por 6 min
        └─ aviso: "vou ler a tela em 5 s" ──► IA local: lazer
 10:42  ALERTA CRÍTICO + tela em preto e branco   [ Já voltei ]
 10:47  IA lê de novo: ainda lazer ──► castigo de 2 min (tela cheia, teclado sem efeito)
 10:52  você clica "Já voltei", a IA vê foco ──► a cor volta
```

## Como funciona

```mermaid
%%{init: {"flowchart": {"htmlLabels": false, "curve": "basis", "nodeSpacing": 60, "rankSpacing": 80}}}%%
flowchart TD
    A["Coletor anota<br/>app, site e música"] --> B{"Análise<br/>a cada 10 min"}
    B -->|"jogo, shorts ou série<br/>por 6 min"| F["Alerta crítico"]
    B -->|"YouTube, Reddit, X<br/>ou desconhecido<br/>por 6 min"| C["Aviso de 5 s<br/>na tela"]
    B -->|"resto"| Z["Nada"]
    C -->|"segue"| D["Lê a tela uma vez<br/>com OCR"]
    C -->|"você cancela"| R["Regras fixas<br/>limite de lazer"]
    D --> E["IA local classifica:<br/>estudo, trabalho<br/>ou lazer"]
    E --> V{"É lazer?"}
    R --> V
    V -->|"sim"| F
    V -->|"não"| Z
```

O alerta fica na tela até você clicar, toca um alarme e só volta depois de 20 minutos.

## Consequências (opcional, experimental)

> [!NOTE]
> A escada está coberta por testes com um Hyprland simulado, mas o castigo ainda não foi exercitado
> em uso real por muito tempo. Teste com `pnpm testar-castigo` antes de depender dela.

Com `[consequences] enabled = true`, um alerta que veio **da IA** abre uma escada. Só a IA vendo foco desfaz.

```mermaid
%%{init: {"flowchart": {"htmlLabels": false, "curve": "basis", "nodeSpacing": 60, "rankSpacing": 80}}}%%
flowchart LR
    A["IA vê lazer"] --> B["Alerta com botão<br/>Já voltei e tela<br/>em preto e branco"]
    B -->|"clicou ou passaram<br/>recheck_minutes"| C{"IA lê a tela<br/>de novo"}
    C -->|"foco"| D["Cor volta"]
    C -->|"ainda lazer ou<br/>leitura cancelada"| E["Castigo: tela cheia<br/>com contagem e<br/>teclado sem efeito"]
    E --> C
```

- O filtro só muda uma opção em memória do Hyprland (`decoration:screen_shader`); nenhum arquivo seu é editado.
- O castigo abre uma janela em tela cheia com contagem regressiva e coloca o Hyprland num modo (submap) em que
  nenhuma tecla faz nada. Dura `penalty_seconds` (padrão 2, 5 e 10 minutos, repetindo o último a cada reincidência).
  Um processo separado devolve o teclado no prazo, mesmo que o coletor caia. `penalty_seconds = []` deixa só o preto e branco.
- Cancelar a leitura da tela no aviso de 5 s conta como fuga. Se a IA não conseguir conferir 3 vezes seguidas
  (PC ocupado, janela sensível), a escada libera a tela para você não ficar preso.
- O coletor sempre devolve a cor ao ligar e ao desligar. Teste com `pnpm testar-cor` e `pnpm testar-castigo`.
- Nenhuma consequência mexe em rede, arquivos ou outros programas.

## Quando a IA não pode decidir

A IA é um extra. Se qualquer coisa der errado, valem as regras fixas, e o monitor continua funcionando.

| Situação | O que acontece |
|---|---|
| IA desligada, sem modelo instalado ou Ollama parado | regras fixas |
| Resposta demorada (`llm_timeout_seconds`) ou fora do formato | regras fixas |
| Modelo remoto ou `cloud` configurado | recusado, regras fixas |
| Processador ocupado ou pouca memória livre | não lê a tela, regras fixas |
| Captura não autorizada, cancelada ou com "não perturbe" ligado | não lê a tela, regras fixas |
| WhatsApp, Gmail, Discord, Telegram, banco ou gerenciador de senhas à vista | não lê a tela, regras fixas |
| Algo com cara de senha ou token no texto lido | texto descartado, regras fixas |
| GPU ocupada, não AMD ou com limite de energia acima de `ollama_gpu_max_watts` | a IA roda no processador |

Sem a IA, duas palavras de `study_keywords` na tela seguram o alerta.

## Privacidade e segurança

- **Tudo local.** A IA só é chamada em endereço deste computador. Nada é enviado para a internet.
- **Sem keylogger, área de transferência, microfone ou webcam.**
- **Tela:** um frame, só quando o veredito depende dele, sempre com aviso antes e permissão do portal do
  Wayland. A imagem fica na memória e é apagada; o texto lido não é salvo.
- **IA:** recebe o título da janela em foco e um trecho do texto lido. Só a categoria é gravada.
- **Navegadores:** o banco guarda o rótulo de sites conhecidos (ex.: "YouTube"), nunca o título da aba.
- **Música:** título e artista dos players listados em `media.players` são gravados.
- **Banco:** `~/.local/share/focus-supervisor/activity.db`, **sem criptografia**, apagado após 7 dias.
  `pnpm apagar-historico` apaga tudo.
- **Controle:** `pnpm pausar` ou o botão do aviso param o monitoramento na hora. Para uso como compromisso
  de foco, `allow_pause = false` em `[general]` tira o botão e faz o programa recusar pausar e parar (é um
  freio de hábito, não um cadeado: quem manda no computador ainda pode encerrar o processo).

> [!CAUTION]
> O bloqueio de janelas sensíveis e o filtro de segredos são listas simples e **podem falhar**. Com algo
> confidencial na tela, cancele a captura no aviso de 5 s ou pause o monitor.

> [!IMPORTANT]
> Rodar IA na placa de vídeo aumenta o consumo. Em fonte fraca isso pode desligar o PC. Por isso o padrão
> é `ollama_num_gpu = 0` (processador).

Falhas de segurança: veja [SECURITY.md](SECURITY.md).

## Requisitos

- Linux com **Hyprland** e `xdg-desktop-portal-hyprland`
- **Node.js 22.13+** em `/usr/bin/node` e **pnpm**
- **SwayNotificationCenter** (`swaync-client`) e `gdbus`
- `playerctl` (música) e `pw-play` (som do alerta)
- Para ler a tela: `tesseract` com os idiomas `por` e `eng`, `python3-gobject`, GStreamer com `pipewiresrc`
- Para a IA: [Ollama](https://ollama.com) e um modelo, por exemplo `qwen3:1.7b`

Testado só em Fedora 43, Hyprland 0.56, i3-9100F e RX 580 8 GB.

## Instalação

```sh
git clone https://github.com/queirozz8/prumo-ai.git
cd prumo-ai
pnpm install && pnpm build
cp config.example.toml config.toml
pnpm start
```

Para ligar a leitura da tela e a IA, edite o `config.toml`:

```toml
[capture]
enabled = true

[analysis]
ollama_enabled = true
ollama_model = "qwen3:1.7b"
ollama_num_gpu = 0   # 99 usa a placa AMD (Vulkan)
```

```sh
ollama pull qwen3:1.7b          # com o servidor no ar; o programa nunca baixa modelos sozinho
pnpm autorizar-captura          # uma vez: marque "Remember this choice for future requests"
pnpm testar-alerta              # mostra o alerta, com o som
```

## Comandos

| Comando | O que faz |
|---|---|
| `pnpm start` / `pnpm parar` | liga / desliga o coletor |
| `pnpm pausar` / `pnpm retomar` | pausa na hora / volta |
| `pnpm status` | está coletando? |
| `pnpm resumo` | tempo por app (`--minutes 60`) |
| `pnpm analisar` | o que o alerta diria sobre os últimos 10 minutos |
| `pnpm relatorio` | o dia de hoje |
| `pnpm players` | players abertos e quais são acompanhados |
| `pnpm testar-aviso` | mostra o aviso de 5 s, sem capturar nada |
| `pnpm testar-cor` / `pnpm testar-castigo` | tela em preto e branco por 3 s / castigo de 10 s (teclado sem efeito) |
| `pnpm testar-captura` | caminho inteiro; mostra só a contagem de palavras |
| `pnpm apagar-historico` | apaga o banco (com o coletor parado) |

Todas as opções estão comentadas em [`config.example.toml`](config.example.toml).

## Iniciar com o Hyprland

No seu `hyprland.conf`, com o caminho onde você clonou:

```ini
exec-once = /caminho/para/prumo-ai/scripts/ollama-local.sh   # só se usar a IA
exec-once = /caminho/para/prumo-ai/scripts/iniciar.sh
```

O log fica em `~/.local/share/focus-supervisor/coletor.log`.

<details>
<summary>Módulo opcional para a Waybar</summary>

```jsonc
"custom/focus": {
  "exec": "cd /caminho/para/prumo-ai && node --disable-warning=ExperimentalWarning dist/src/cli.js status --json",
  "return-type": "json",
  "interval": 10,
  "signal": 8
}
```

</details>

## Desempenho medido

Com `qwen3:1.7b`, que sai da memória depois de cada consulta:

| Onde a IA roda | Tempo por decisão | Consumo |
|---|---|---|
| i3-9100F (processador) | 27 a 36 s | CPU acima de 90%, até 1,7 GB de RAM |
| RX 580 (Vulkan) | cerca de 4 s | pico de 65 W, cerca de 1,4 GB de VRAM |

O coletor usa menos de 1 s de CPU a cada meia hora e cerca de 80 MB de memória.

Em 35 casos de teste inventados, o modelo acertou 34, mas os mesmos casos serviram para escolher o
prompt. No uso real, espere mais erros.

## Limitações

- Só Hyprland. Sem interface própria.
- Jogo nativo fora do Steam/gamescope não é reconhecido pela regra.
- Site fora da lista aparece só como o navegador.
- A IA julga a janela em foco no momento da análise.
- Os 5 minutos antes de ficar ocioso ainda contam como uso.
- Suspensão e reconexão foram testadas só com um Hyprland simulado.

## Projetos parecidos

Se este não servir, vale olhar:

- [ActivityWatch](https://github.com/ActivityWatch/activitywatch): registro de tempo maduro e multiplataforma, sem alertas com IA.
- [Dayflow](https://github.com/JerryZLiu/Dayflow): transforma a tela numa linha do tempo, para macOS.
- [arjinexe/focusguard](https://github.com/arjinexe/focusguard): detecção com título, OCR e modelo de visão via Ollama, mas só em X11 (usa `xdotool`), então não roda no Hyprland.
- [Focus-Guard](https://github.com/ricardo55ribeiro/Focus-Guard): você declara um objetivo e a IA local cobra, no Windows.

## Desenvolvimento

```sh
pnpm lint && pnpm typecheck && pnpm test
```

Decisões e histórico em [`docs/`](docs/).

## Licença

[MIT](LICENSE)
