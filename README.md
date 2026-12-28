# Migração de servidor do Discord

Copia a estrutura e o histórico de um servidor do Discord para o computador, com um Markdown por canal, e recria tudo em outro servidor.

**Para instalar e usar, siga [docs/INSTALACAO.md](docs/INSTALACAO.md).** Resumo dos comandos, na ordem:

| Comando | Faz |
|---|---|
| `npm.cmd run check` | Confere o acesso do bot |
| `npm.cmd run export -- --members` | Copia o servidor antigo |
| `npm.cmd run restore` | Recria cargos, canais e emojis |
| `npm.cmd run messages -- --all` | Reinsere as mensagens |
| `npm.cmd run member-roles` | Devolve os cargos a quem já entrou |
| `npm.cmd test` | Roda os testes, sem acessar o Discord |

Os comandos que escrevem no servidor novo só simulam. Para executar, acrescente `--apply` depois de `--`. Exemplo: `npm.cmd run restore -- --apply`.

Os dados e o token ficam em `C:\Users\<usuário>\discord-migracao`, fora desta pasta.

- [Viabilidade, limites e privacidade](docs/VIABILIDADE.md)
- [Plano técnico](docs/PLANO.md)
