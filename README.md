# Focus Supervisor

Monitor local de atividade para Hyprland. **Fase 1:** só mede quanto tempo cada aplicativo ficou em primeiro plano.
Sem captura de tela, OCR, IA, áudio ou rede.

```sh
pnpm install
pnpm build
pnpm start                  # liga (Ctrl+C para parar)
pnpm resumo                 # últimos 10 minutos
pnpm resumo --minutes 60
pnpm status
pnpm parar                  # de outro terminal
pnpm apagar-historico       # com o coletor parado
```

- Configuração: copie `config.example.toml` para `config.toml`.
- Dados: `~/.local/share/focus-supervisor/activity.db`, apagados após 7 dias.
- Verificação: `pnpm lint && pnpm typecheck && pnpm test`.

## Limitações desta fase

- Ainda não detecta inatividade nem tela bloqueada (Fase 3): tempo parado conta para a janela em foco.
- Sem títulos, um navegador aparece só pelo nome; não separa YouTube de documentação.
- A reconexão foi testada com um Hyprland simulado, não reiniciando o seu.
