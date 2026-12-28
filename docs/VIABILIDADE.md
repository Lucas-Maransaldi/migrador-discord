# Viabilidade: migração do servidor do Discord

Pesquisa feita em 26/12/2026 na documentação oficial do Discord. Nada foi testado ainda com um bot real.

## Conclusão

O projeto é viável, **desde que alguém da equipe ainda tenha "Gerenciar Servidor" ou "Administrador" no servidor antigo**. Sem isso, não há como instalar o bot.

Antes de migrar, vale tentar recuperar a propriedade do servidor, porque isso pode dispensar o projeto.

## 1. Tentar primeiro: recuperar a propriedade

| Situação | O que fazer |
|---|---|
| Alguém ainda está logado na conta do dono (PC, celular, navegador) | Transferir a propriedade em Configurações do Servidor > Membros. O guia oficial não menciona confirmação por e-mail, só o código de 2FA, se estiver ativo. **Resolve sem migração.** [Guia](https://support.discord.com/hc/en-us/articles/216273938) |
| A conta do dono tem telefone vinculado | Tentar o login pelo telefone. [Guia](https://support.discord.com/hc/en-us/articles/4423385681175) |
| O e-mail pode ser recuperado | Pedir ao provedor de e-mail. O suporte do Discord não troca o e-mail da conta. |
| Nada disso funciona | Pedir ao Discord a transferência por dono inativo. [Critérios](https://support.discord.com/hc/en-us/articles/26286635870359) |

Critérios da transferência por dono inativo:

- o servidor tem 100 membros, contados por usuários ativos;
- o dono está sem acessar a conta há pelo menos um mês;
- quem pede é administrador ou moderador e esteve ativo nos últimos 30 dias;
- o servidor não é monetizado.

Entrar na conta do dono provavelmente reinicia a contagem de inatividade.

## 2. O que dá para migrar

| Item | Lê do antigo | Recria no novo | Observação |
|---|---|---|---|
| Cargos, cores e permissões | Sim | Sim | Cargos de bots e de booster não: são criados pelo próprio Discord |
| Categorias, canais e permissões por canal | Sim | Sim | Permissões dadas a um membro específico ficam só no relatório |
| Fóruns, anúncios e palcos | Sim | Sim | O servidor novo precisa ser do tipo Comunidade; o bot ativa isso |
| Emojis e stickers | Sim | Sim, até o limite | Sem boost: 50 emojis e 5 stickers |
| Mensagens e threads | Sim | Sim, com perdas | Ver seção 3 |
| Anexos | Sim | Sim, até o limite de upload | 20 MiB por arquivo segundo a documentação; outra página oficial diz 10 MB |
| AutoMod, onboarding, eventos e sons | Sim | Não nesta versão | Ficam salvos em JSON para refazer à mão |
| Membros | Lista e cargos | Não | Precisam entrar por convite. Depois o bot devolve os cargos comuns |
| Mensagens diretas e mensagens apagadas | Não | Não | O bot não tem acesso |

## 3. O que muda nas mensagens reinseridas

- Aparecem com o nome e o avatar do autor, mas são publicadas pelo bot.
- A data do Discord será a da reinserção. A data original vai escrita no texto.
- Respostas viram uma citação curta. Reações e enquetes viram texto.
- O processo é lento. Estimativa, ainda sem teste: 1.000 mensagens em 35 minutos; 10.000 no mesmo canal em 5h30. Por isso a reinserção é feita por canal escolhido.

## 4. Riscos

| Risco | Como o plano trata |
|---|---|
| O último administrador sai ou perde o acesso | Instalar o bot e exportar o quanto antes |
| Cópia incompleta sem erro aparente: a API omite os canais que o bot não vê | Uma checagem inicial compara as listas de canais e bloqueia a exportação |
| Os links dos anexos expiram | Os arquivos são baixados durante a exportação |
| Queda no meio do processo | Tudo é retomável, sem duplicar |
| Bloqueio por criar cargos demais (há relatos após cerca de 250 em 48h) | Testar com poucos cargos, sem ficar apagando e recriando |
| Vazamento do token ou das conversas | Ficam fora do OneDrive e do Git, em disco criptografado |

## 5. Regras e privacidade

O Discord exige dos bots ([Termos](https://support-dev.discord.com/hc/en-us/articles/8562894815383), [Política](https://support-dev.discord.com/hc/en-us/articles/8563934450327)):

- ter uma política de privacidade, com link no portal;
- guardar os dados criptografados;
- apagar os dados quando não forem mais necessários ou quando o usuário pedir;
- não usar conta de usuário como bot.

Migrar a própria comunidade com um bot oficial, instalado por um administrador, parece legítimo. Isso é interpretação: não encontramos texto do Discord que aprove ou proíba esse caso.

As mensagens também são dados pessoais pela LGPD. Na prática:

- avisem os membros antes;
- decidam canal a canal sobre os privados;
- definam uma data para apagar a exportação.

Guardar os MDs para sempre conflita com essas regras.

## 6. Por que não usar uma ferramenta pronta

| Ferramenta | O que falta |
|---|---|
| Modelo de Servidor do Discord | Não copia mensagens, fóruns, anúncios nem palcos. **Serve como seguro imediato** |
| Xenon | Limite de 50 a 250 mensagens por canal; não gera MD |
| DiscordChatExporter | Exporta bem o histórico, mas não gera MD nem recria nada |
| discord-backup | Não gera MD; suporte a fóruns não encontrado |

Nenhuma das ferramentas avaliadas entrega estrutura, um MD por canal e reinserção juntos.

## 7. O que só vocês podem fazer

O passo a passo detalhado está em [INSTALACAO.md](INSTALACAO.md).

1. **Hoje:** no servidor antigo, criar um modelo em Configurações do Servidor > Modelo de Servidor e guardar o link. Não apagar o servidor antigo.
2. Tentar recuperar a propriedade (seção 1).
3. Criar o servidor novo com uma conta segura, com 2FA. Bots não podem mais criar servidores.
4. Criar o bot no [portal](https://discord.com/developers/applications), com uma conta própria e com 2FA. Não usar a conta perdida.
   - Em **Bot > Reset Token**, copiar o token para um gerenciador de senhas. Nunca colar em chat nem enviar a um agente.
   - Em **Bot > Privileged Gateway Intents**, ligar **Message Content** e **Server Members**.
   - Em **Installation**, pôr o Install Link em **None**. Depois, em **Bot**, desligar **Public Bot**.
   - Preencher o link da política de privacidade.
5. Ativar o BitLocker no disco, ou outra criptografia equivalente.
6. Criar o arquivo `C:\Users\<usuário>\discord-migracao\.env`:

   ```
   DISCORD_TOKEN=
   OLD_GUILD_ID=
   NEW_GUILD_ID=
   ```

   Para copiar os IDs, ligar o Modo Desenvolvedor no Discord e clicar com o botão direito no servidor.
7. Instalar o bot nos dois servidores, trocando `ID` pelo Application ID:
   `https://discord.com/oauth2/authorize?client_id=ID&scope=bot&permissions=8`
   - Com o bot privado, só o dono do app (ou a equipe dona, no portal) consegue instalar, e precisa ter acesso de administrador **nos dois** servidores. Se for outra pessoa, deixar o bot público só durante a instalação.
   - `permissions=8` é Administrador. No servidor antigo, isso garante a leitura dos canais privados, e o código só faz leitura lá. A alternativa restrita é `permissions=17180984352`, liberando cada canal privado à mão.
8. Ao terminar: remover o bot dos dois servidores, resetar o token e apagar a exportação na data combinada.
