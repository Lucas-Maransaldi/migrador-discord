# Guia de instalação e uso

Este guia leva você do zero até o servidor novo pronto. Não é preciso saber programar. Siga na ordem e só avance quando o resultado do passo for o descrito.

**Como o bot funciona:** ele é uma ferramenta que você roda no seu computador. Não precisa de hospedagem. No Discord, ele aparece offline quase o tempo todo e só fica online por instantes, durante a checagem. Isso é normal.

**Nomes de menus:** o portal do Discord é em inglês e muda de vez em quando. Os nomes foram conferidos na documentação em 28/12/2026, mas podem variar. Se não achar um botão, procure um nome parecido na mesma página.

**Três regras de segurança:**

- **O token do bot é uma senha.** Não cole em chat, e-mail, print nem em conversa com IA. Ele só vai no gerenciador de senhas e no arquivo `.env`.
- **Não envie a ninguém a pasta `discord-migracao`.** Ela guarda o token e as conversas.
- **Não apague o servidor antigo.**

## Parte 1. Antes de começar

1. No servidor **antigo**, abra **Configurações do Servidor > Modelo de Servidor**, gere um modelo e guarde o link. É um seguro rápido: copia canais e cargos, mas não as mensagens.
2. Escolha a conta que vai criar o bot. Ela precisa ser uma conta de vocês, com acesso garantido. **Nunca a conta perdida.**
3. Ative a verificação em duas etapas (2FA) nessa conta, em **Configurações de Usuário > Minha Conta**. Guarde os códigos de backup.
4. Veja se essa mesma conta consegue instalar o bot nos dois servidores:

   | Servidor | O que a conta precisa ter |
   |---|---|
   | Antigo | Administrador |
   | Novo | Ser dona ou ter Administrador |

   **O caminho mais simples é usar o perfil que é Administrador no antigo** e dar a ele Administrador no novo.

5. Se quem cria o bot e quem instala forem contas diferentes, leia isto antes de seguir. Um bot privado só pode ser instalado pela conta que o criou. Há duas saídas:

   - **Deixar o bot público só durante a instalação.** Pule o passo 7 da Parte 2 e volte a ele depois da Parte 5.
   - **Passar o bot para uma equipe (Team) no portal.** Os membros da equipe podem instalar o bot privado, e todos precisam de 2FA. Atenção: um bot passado para uma equipe **não volta** para a conta pessoal.

6. Avise os membros de que as mensagens serão copiadas. Decida quais canais privados entram e em que data a cópia será apagada.

## Parte 2. Criar o bot

1. Entre em <https://discord.com/developers/applications> com a conta escolhida.
2. Clique em **New Application** (ou **Create App**), dê um nome e confirme em **Create**. Deve abrir a página **General Information**.
3. Copie o **Application ID** e guarde. Ele não é secreto.
4. Ainda em **General Information**, preencha o link da política de privacidade em **Privacy Policy URL** e salve. O Discord exige que os bots tenham uma.
5. No menu lateral, abra **Bot**. Em **Privileged Gateway Intents**, ligue estas duas opções e salve:
   - **Server Members Intent**
   - **Message Content Intent**

   Sem a segunda, as mensagens são copiadas vazias.

6. Abra **Installation**. Em **Install Link**, escolha **None** e salve.
7. Volte a **Bot**, desligue **Public Bot** e salve. Se der erro, o passo 6 não foi salvo.
8. Ainda em **Bot**, clique em **Reset Token** e confirme. O portal pode pedir o código de 2FA. O token aparece **uma única vez**.
9. Copie o token direto para o gerenciador de senhas. Se perdê-lo, clique em **Reset Token** de novo: o anterior deixa de funcionar.

## Parte 3. Copiar os IDs dos servidores

1. No Discord do computador, clique na engrenagem ao lado do seu nome.
2. Abra **Avançado** e ligue o **Modo desenvolvedor**.
3. Clique com o botão direito no ícone do servidor **antigo** e escolha **Copiar ID do servidor**. Anote como "antigo".
4. Faça o mesmo no servidor **novo**. Anote como "novo".

Cada ID deve ter de 17 a 20 números. **Confira qual é qual:** o bot só lê o antigo e escreve no novo.

## Parte 4. Preparar o computador

### 4.1 Proteger o disco

As conversas ficarão gravadas no computador, então o disco deve estar criptografado.

1. No menu Iniciar, procure **Gerenciar BitLocker**.
2. Se o disco `C:` aparecer como ativado, está pronto.
3. Se não, clique em **Ativar BitLocker** e siga as instruções. Guarde a chave de recuperação **fora deste computador**. Sem ela, você pode perder o acesso ao disco.

O BitLocker existe no Windows Pro, Enterprise e Education. No Windows Home, procure **Criptografia do dispositivo** nas Configurações; nem todo computador tem.

### 4.2 Baixar o projeto e abrir o terminal

1. Baixe o projeto: <https://github.com/Lucas-Maransaldi/migrador-discord/archive/refs/heads/main.zip>
2. Clique com o botão direito no arquivo baixado e escolha **Extrair Tudo**. Extraia para uma pasta que você não vá apagar.
3. Abra a pasta extraída até ver o arquivo `package.json`. Pode haver uma pasta `migrador-discord-main` dentro de outra com o mesmo nome.
4. Segure **Shift** e clique com o botão direito em um espaço vazio da pasta.
5. Escolha **Abrir janela do PowerShell aqui**. Abre uma janela com o caminho terminado em `migrador-discord-main>`.

Se a opção não aparecer, abra o **Windows PowerShell** pelo menu Iniciar e use o comando abaixo, trocando o texto entre aspas pelo caminho da pasta. Para copiar o caminho, clique na barra de endereço do Explorador de Arquivos. **Mantenha as aspas.**

```powershell
cd "CAMINHO\DA\PASTA\migrador-discord-main"
```

Todos os comandos deste guia são digitados nessa janela, um por vez, com **Enter** no fim.

### 4.3 Conferir o Node.js

```powershell
node -v
```

Deve aparecer `v24.2.0` ou um número maior. Se aparecer erro ou um número menor, instale a versão **LTS** de <https://nodejs.org>, feche o terminal, abra de novo e repita.

### 4.4 Instalar as dependências

```powershell
npm.cmd install
```

Leva cerca de um minuto. No fim, não deve haver linhas com `npm error`.

> Este guia usa `npm.cmd` em vez de `npm`. É o mesmo programa, mas o Windows costuma bloquear a forma curta no PowerShell.

### 4.5 Criar a pasta de dados e o arquivo `.env`

A pasta fica fora do OneDrive de propósito, para que o token e as conversas não subam para a nuvem. Não a mova.

1. Crie a pasta. Deve aparecer o nome `discord-migracao`:

   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\discord-migracao"
   ```

2. Crie o arquivo já com o nome certo. Não aparece nada, e isso é o esperado. Se o arquivo já existir, ele não é alterado:

   ```powershell
   if (-not (Test-Path "$env:USERPROFILE\discord-migracao\.env")) { Set-Content "$env:USERPROFILE\discord-migracao\.env" "DISCORD_TOKEN=", "OLD_GUILD_ID=", "NEW_GUILD_ID=" }
   ```

3. Abra o arquivo no Bloco de Notas:

   ```powershell
   notepad "$env:USERPROFILE\discord-migracao\.env"
   ```

4. Devem aparecer três linhas. Complete cada uma logo depois do `=`, sem espaços nem aspas:

   | Linha | O que colocar |
   |---|---|
   | `DISCORD_TOKEN=` | O token do bot |
   | `OLD_GUILD_ID=` | O ID do servidor **antigo** |
   | `NEW_GUILD_ID=` | O ID do servidor **novo** |

5. Salve com **Ctrl+S** e feche. Não use "Salvar como": o Bloco de Notas pode mudar o nome para `.env.txt`, e o bot não o encontraria.
6. Confira o nome:

   ```powershell
   Get-ChildItem "$env:USERPROFILE\discord-migracao" -Name
   ```

   Deve aparecer `.env`. Se aparecer `.env.txt`, veja a Parte 8.

### 4.6 Impedir que o computador suspenda

A cópia pode levar horas, e o computador precisa ficar ligado e com internet.

1. Abra **Configurações > Sistema > Energia e suspensão**.
2. Em **Suspender**, escolha **Nunca** para quando estiver conectado à tomada.
3. No notebook, deixe na tomada e com a tampa aberta.
4. Em **Configurações > Atualização e Segurança**, pause as atualizações para evitar que o Windows reinicie no meio.

Desfaça isso quando terminar. A tela pode apagar sem problema.

## Parte 5. Instalar o bot nos dois servidores

1. Copie este link para o Bloco de Notas e troque `ID` pelo **Application ID** da Parte 2:

   ```
   https://discord.com/oauth2/authorize?client_id=ID&scope=bot&permissions=8
   ```

2. Confirme que o navegador está logado na conta que vai instalar.
3. Abra o link, escolha o servidor **antigo**, mantenha **Administrador** marcado e autorize.
4. Abra o link de novo e faça o mesmo com o servidor **novo**.
5. Confira se o bot aparece na lista de membros dos dois, offline.
6. No servidor **novo**, abra **Configurações do Servidor > Cargos**. Arraste o cargo do bot, que tem o nome dele, para o **topo da lista** e salve. O bot só mexe em cargos que estão abaixo do dele.
7. Se você deixou o bot público, volte agora à Parte 2 e faça o passo 7.

O bot pede Administrador para enxergar todos os canais privados. No servidor antigo, o programa só faz leitura.

## Parte 6. Rodar a migração

**Três coisas para saber antes:**

- **Simulação primeiro.** Os comandos que escrevem no servidor novo só mostram o que fariam. Eles só executam de verdade com `--apply`.
- **O `--` sozinho é obrigatório** antes das opções, com espaço dos dois lados. Certo: `npm.cmd run restore -- --apply`. Sem ele, a opção é ignorada.
- **Pode interromper.** Aperte **Ctrl+C** para parar. Se perguntar "Deseja finalizar o arquivo em lotes (S/N)?", responda `S`. Para continuar, rode o mesmo comando de novo: ele segue de onde parou. O mesmo vale se a internet cair.

Não rode dois comandos ao mesmo tempo.

### 6.1 Checar

```powershell
npm.cmd run check
```

Confere o token, as intents, as permissões e se há canais que o bot não enxerga. Não grava nada. Só avance quando não houver erros. Se houver, veja a Parte 8.

### 6.2 Exportar o servidor antigo

Faça isso **o quanto antes**, enquanto o perfil Administrador ainda tem acesso.

```powershell
npm.cmd run export -- --members
```

A opção `--members` salva os cargos de cada membro, necessários no passo 6.5.

Para deixar canais de fora, use os IDs deles, sem espaço depois da vírgula. Para copiar o ID, clique com o botão direito no canal:

```powershell
npm.cmd run export -- --members --exclude "ID1,ID2"
```

No fim aparece um resumo por canal. Confira:

1. Canais com 0 mensagens estão mesmo vazios no Discord?
2. Abra a pasta e leia alguns arquivos `.md` em `export\channels`, comparando com o Discord:

   ```powershell
   explorer "$env:USERPROFILE\discord-migracao"
   ```

Os arquivos `.md` servem só para leitura. Editá-los não muda o que será publicado no servidor novo.

> A opção `--allow-incomplete` exporta mesmo com canais ocultos, mas a cópia fica incompleta. Use só se vocês aceitarem perder esses canais.

### 6.3 Recriar cargos e canais no servidor novo

1. Simule:

   ```powershell
   npm.cmd run restore
   ```

2. Leia a lista do que será criado e, com atenção, **do que se perde**.
3. Se estiver de acordo, execute:

   ```powershell
   npm.cmd run restore -- --apply
   ```

4. Confira no Discord se cargos, categorias e canais apareceram. Veja também se os canais privados continuam privados, **antes** de convidar pessoas.

O bot não apaga nada no servidor novo. Os canais que já existiam continuam lá.

### 6.4 Reinserir as mensagens

As mensagens saem com o nome e a foto do autor, mas publicadas pelo bot e com a data original escrita no texto. É a etapa mais lenta. Pela estimativa, ainda não testada, 1.000 mensagens levam uns 35 minutos, e 10.000 no mesmo canal, umas 5h30.

1. Comece por **um canal pequeno**. Use o ID do canal no servidor **antigo**, que também aparece no fim do nome do arquivo `.md`. Simule:

   ```powershell
   npm.cmd run messages -- --channels "ID1"
   ```

2. Veja a quantidade e o tempo estimado. Depois execute:

   ```powershell
   npm.cmd run messages -- --channels "ID1" --apply
   ```

3. Confira o resultado no Discord. Se estiver bom, siga com outros canais, separando os IDs por vírgula, sem espaço:

   ```powershell
   npm.cmd run messages -- --channels "ID1,ID2" --apply
   ```

4. Ou simule todos os canais de uma vez:

   ```powershell
   npm.cmd run messages -- --all
   ```

5. E execute:

   ```powershell
   npm.cmd run messages -- --all --apply
   ```

No fim, leia os avisos. Eles também ficam em `messages-report.jsonl`, na pasta `discord-migracao`: anexos grandes demais, por exemplo, não são reinseridos, mas continuam salvos no computador.

### 6.5 Devolver os cargos aos membros

O bot não transfere pessoas. Elas precisam entrar no servidor novo por convite.

1. Envie o convite e espere os membros entrarem.
2. Simule:

   ```powershell
   npm.cmd run member-roles
   ```

3. Se a lista estiver certa, execute:

   ```powershell
   npm.cmd run member-roles -- --apply
   ```

4. Repita sempre que mais pessoas entrarem.

Cargos com poder de administração ou moderação **não** são devolvidos automaticamente. O programa lista quem os tinha, e vocês decidem e concedem à mão.

## Parte 7. Encerrar

Faça isso só quando as mensagens estiverem conferidas e os membros já tiverem recebido os cargos. Depois de apagar os dados, não dá para reinserir mais nada sem exportar de novo.

1. No servidor **novo**, abra **Configurações do Servidor > Integrações > Webhooks** e exclua os que o bot criou. As mensagens já publicadas continuam lá.
2. Nos **dois** servidores, clique com o botão direito no bot, na lista de membros, e escolha **Expulsar**.
3. No portal, abra o aplicativo, vá em **Bot** e clique em **Reset Token**. Não copie o token novo. O antigo deixa de funcionar.
4. Na data combinada, apague os dados. **Este comando apaga tudo de vez, sem passar pela Lixeira:**

   ```powershell
   Remove-Item -Recurse -Force "$env:USERPROFILE\discord-migracao"
   ```

5. Confirme que a pasta sumiu. Deve aparecer `False`:

   ```powershell
   Test-Path "$env:USERPROFILE\discord-migracao"
   ```

6. Apague o token do gerenciador de senhas e qualquer cópia da pasta que tenha feito.
7. Volte a configuração de suspensão e as atualizações do Windows ao normal.

## Parte 8. Problemas comuns

As mensagens na tela podem ter palavras diferentes destas.

| O que acontece | Causa provável | O que fazer |
|---|---|---|
| "a execução de scripts foi desabilitada neste sistema", citando `npm.ps1` | O PowerShell bloqueia `npm` | Use `npm.cmd` no lugar de `npm`. Não é preciso mudar a segurança do Windows |
| `npm` ou `node` "não é reconhecido" | Node.js não instalado, ou terminal aberto antes da instalação | Refaça o passo 4.3 em uma janela nova |
| Erro com `ENOENT` e `package.json`, ou `Missing script` | O terminal está em outra pasta | Refaça o passo 4.2 |
| `Cannot find package 'discord.js'` | Dependências não instaladas | Refaça o passo 4.4 |
| Arquivo `.env` não encontrado | Pasta errada ou arquivo salvo como `.env.txt` | Se a conferência do passo 4.5 mostrar só `.env.txt`, rode o comando abaixo da tabela |
| `DISCORD_TOKEN` vazio, ou ID que "deve ter de 17 a 20 dígitos" | `.env` incompleto ou não salvo | Abra o `.env` de novo (4.5, passo 3), corrija e salve |
| Token inválido, `401` ou `Unauthorized` | Token copiado pela metade, com espaço, ou já trocado | Gere outro com **Reset Token** e atualize o `.env` |
| Servidor não encontrado, `Unknown Guild` ou `Missing Access` | Bot não instalado naquele servidor, ou ID errado | Refaça as Partes 3 e 5 |
| Aviso de intent desligada, `Disallowed intents` ou muitas mensagens vazias | Intents desligadas no portal | Refaça o passo 5 da Parte 2, salve e rode o `check`. Se já exportou com mensagens vazias, **não siga**: peça ajuda, porque a exportação precisa ser refeita desde o início |
| Canais ocultos ou permissão faltando no servidor antigo | O bot está sem Administrador | No servidor antigo, dê Administrador ao cargo do bot e rode o `check` de novo |
| `403` ou `Missing Permissions` no servidor novo | Bot sem Administrador, ou cargo dele abaixo dos outros | Refaça o passo 6 da Parte 5 e confira a permissão |
| O bot não deixa ser instalado | O bot é privado, e a conta não é a que o criou | Veja o passo 5 da Parte 1 |
| O servidor não aparece na lista ao instalar | Navegador logado em outra conta, ou conta sem permissão | Entre com a conta certa e abra o link de novo |
| O Discord exige 2FA | O servidor exige 2FA da moderação | Ative o 2FA na conta que criou o bot e na que instala |
| O comando só simula ou ignora uma opção | Faltou o `--` sozinho | Use `npm.cmd run restore -- --apply` |
| Parece travado | O Discord limita a velocidade | Espere. Se passar de 30 minutos sem mudança, use **Ctrl+C** e rode de novo |

Para corrigir o nome `.env.txt`, sem aparecer nada se der certo:

```powershell
Rename-Item "$env:USERPROFILE\discord-migracao\.env.txt" ".env"
```

Se o erro continuar, copie a mensagem e peça ajuda. **Antes de enviar, confira se ela não contém o token**, e nunca envie o arquivo `.env`.

## Fontes

- [Criar o aplicativo, o token e o link de instalação](https://docs.discord.com/developers/quick-start/getting-started)
- [Intents privilegiadas](https://docs.discord.com/developers/events/gateway)
- [Instalação de bots, bot privado e 2FA](https://docs.discord.com/developers/topics/oauth2)
- [Equipes (Teams)](https://docs.discord.com/developers/topics/teams)
- [Hierarquia de cargos](https://docs.discord.com/developers/topics/permissions)
- [Copiar IDs](https://support.discord.com/hc/en-us/articles/206346498)
- [Adicionar e remover aplicativos](https://support.discord.com/hc/en-us/articles/21334461140375)
- [Modelos de servidor](https://support.discord.com/hc/en-us/articles/360041033511)
- [Criptografia no Windows](https://support.microsoft.com/en-us/windows/device-encryption-in-windows-cf7e2b6f-3e70-4882-9532-18633605b7df)
