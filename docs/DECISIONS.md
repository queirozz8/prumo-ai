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
