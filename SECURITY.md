# Segurança

## Como avisar

Não abra uma issue pública para falha de segurança ou de privacidade. Use
**Security → Report a vulnerability** neste repositório.

Nunca anexe o `activity.db`, o `config.toml`, o token de captura ou capturas da sua tela.

## O que o programa promete

- Só fala com a IA em endereço deste computador e recusa modelos remotos.
- Não grava imagens nem o texto lido da tela.
- Só captura a tela depois do aviso e com a permissão do portal.
- Não fecha, pausa nem controla outros aplicativos.

Quebrar qualquer um desses pontos é uma falha que queremos saber.

## O que ele não protege

- O banco local não é criptografado. Quem acessa o seu usuário lê o histórico.
- A lista de janelas sensíveis e o filtro de segredos podem deixar algo passar.
- O texto de uma página pode tentar enganar a IA. A resposta é limitada a três categorias, então o pior
  caso é um veredito errado.
