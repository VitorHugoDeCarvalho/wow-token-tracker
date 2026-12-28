# WoW Token: preço e avisos

Acompanha o preço do WoW Token nos servidores das Américas e avisa no Telegram quando ele entra em uma faixa que você escolheu ou atinge o menor valor dos últimos 7 dias. Roda no GitHub, então funciona com o computador desligado.

**Interface:** https://vitorhugodecarvalho.github.io/wow-token-tracker/

## Configuração (uma vez só)

Você vai juntar quatro valores e guardá-los nos segredos do repositório. Não os coloque em arquivos: este repositório é público.

### 1. Credenciais da Blizzard

1. Entre em https://community.developer.battle.net/access/clients com sua conta Battle.net. Pode ser preciso ativar o autenticador.
2. Clique em **Create Client**.
3. Dê um nome **único entre todos os usuários da Blizzard**, como `seu-apelido-wow-token-4821`. Em "Service URL", marque a opção de que você não tem uma. Se pedir uma URL de redirecionamento, use `http://localhost`. Em uso pretendido, escreva algo como "acompanhar o preço do WoW Token".
4. Salve, abra o cliente criado e copie o **Client ID** e o **Client Secret**. Eles podem levar até 15 minutos para funcionar.

Se aparecer erro 500 ao salvar, troque o nome por outro mais incomum e tente de novo. É um problema conhecido do site da Blizzard.

### 2. Bot do Telegram

1. No Telegram, abra uma conversa com [@BotFather](https://t.me/BotFather) e envie `/newbot`.
2. Escolha um nome e um usuário terminado em `bot`. Ele responde com o **token do bot**, parecido com `123456789:AAE...`.
3. Abra a conversa com o seu novo bot e envie qualquer mensagem. Sem isso, ele não pode escrever para você.
4. No navegador, abra `https://api.telegram.org/bot<TOKEN>/getUpdates`, trocando `<TOKEN>` pelo token do bot.
5. Procure `"chat":{"id":123456789` e copie o número: é o seu **chat id**. Se aparecer `"result":[]`, envie outra mensagem ao bot e recarregue.

### 3. Segredos no GitHub

Em [Settings → Secrets and variables → Actions](https://github.com/VitorHugoDeCarvalho/wow-token-tracker/settings/secrets/actions), clique em **New repository secret** e crie estes quatro, com os nomes exatos:

| Nome | Valor |
|---|---|
| `BLIZZARD_CLIENT_ID` | Client ID da Blizzard |
| `BLIZZARD_CLIENT_SECRET` | Client Secret da Blizzard |
| `TELEGRAM_BOT_TOKEN` | Token do BotFather |
| `TELEGRAM_CHAT_ID` | Seu chat id |

### 4. Página da interface

Se o endereço da interface ainda não abrir: em [Settings → Pages](https://github.com/VitorHugoDeCarvalho/wow-token-tracker/settings/pages), escolha **Deploy from a branch**, branch `main`, pasta `/docs`, e salve. Ela entra no ar em alguns minutos.

### 5. Teste

Em [Actions → Verificar preço](https://github.com/VitorHugoDeCarvalho/wow-token-tracker/actions/workflows/check.yml), clique em **Run workflow** com a opção de teste marcada. A mensagem deve chegar no Telegram em cerca de um minuto. Se falhar, o erro da execução diz qual segredo conferir.

## Como usar a interface

- **Adicionar faixa** cria um aviso. Preencha "De" e "Até", ou só um deles: só "Até" avisa quando o preço cair até aquele valor, só "De" avisa quando subir até ele.
- Você também pode arrastar as alças da faixa no gráfico.
- Ao salvar pela primeira vez, a página pede um token do GitHub e mostra como criá-lo. Dê acesso só a este repositório, com **Contents: Read and write**. Ele fica guardado apenas no seu navegador; em outro aparelho, você precisa informá-lo de novo.

Para trocar o token, use **Configurar acesso**.

## Como os avisos funcionam

- O preço é verificado a cada 30 minutos. O GitHub às vezes atrasa ou pula uma execução.
- Você recebe um aviso quando o preço **entra** na faixa, não a cada verificação. O mesmo aviso só se repete depois do intervalo escolhido (6 horas por padrão).
- Mudar os limites de uma faixa faz com que ela avise de novo, se o preço já estiver dentro.
- O aviso de menor preço começa depois de um dia de histórico.
- Se o Telegram falhar, o aviso é tentado de novo na verificação seguinte.

## Se os avisos pararem

O GitHub pode desativar execuções agendadas em repositórios públicos após 60 dias sem atividade. Se acontecer, abra a aba **Actions**, escolha **Verificar preço** e clique em **Enable workflow**.

## Arquivos

- `check_token.py`: consulta o preço e decide os avisos, sem dependências externas
- `config.json`: faixas e opções, editado pela interface
- `data/`: histórico de preços (1 ano) e controle de avisos enviados
- `docs/`: a interface

Testes: `python3 -m unittest discover tests`
