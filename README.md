# Jogo da Faca — Live TikTok

A mesma tela do jogo no Muse: mesmos ícones, botões, ajustes, fila,
prateleira de fotos reveladas e contadores. A faca corta em pixels e
revela a foto de quem participa da tua live — quanto maior a
participação, mais fino o corte. **No final, a foto aparece nítida:**

| Participação | Corte da faca |
|---|---|
| Comentário | 32×32 pixels (1.024 no total) |
| Follow (seguir) | 40×40, passa na frente dos comentários |
| Presente | fura a fila; quanto maior, mais fino — até 144×144, com faca dourada nos presentes de 100 moedas ou mais |

Curtidas sobem no contador e enchem a tela de corações. Sem ninguém na
fila, a faca corta desenhos de aquecimento até alguém comentar.

São **duas partes**, e as duas são de graça:

| Parte | O que é | Onde fica |
|---|---|---|
| **A tela do jogo** (`index.html` e companhia) | A página que tu abre no celular | GitHub Pages (deste repositório) |
| **A ponte** (pasta `ponte/`) | Servidorzinho que entra na live e repassa comentários, follows, presentes e curtidas | Um serviço gratuito de servidor (ex.: Render) |

> Por que precisa da ponte? No Muse quem faz esse papel é o servidor do
> próprio jogo; fora dele, o GitHub Pages só guarda a página e não roda
> servidor, e o navegador do celular não consegue entrar sozinho na sala
> da live. A ponte faz isso **sem senha e sem chave** — ela só lê o que
> acontece na live pública. É a única diferença, e ela não aparece na tela.

---

## Passo 1 — Criar o repositório e subir os arquivos

1. Entra no GitHub com tua conta (**netmundo**) e toca em **New repository**
   (botão verde ou o **+** no topo).
2. Nome do repositório: `jogo-da-faca` · deixa **Public** · **Create repository**.
3. Na página do repositório novo, toca em **uploading an existing file**
   (ou **Add file → Upload files**).
4. Descompacta este ZIP no celular/computador e sobe **todos os arquivos e
   pastas de dentro dele** (o `index.html`, o `config.js`, a pasta `icons`,
   a pasta `ponte`, etc.) — sem a pasta de fora, direto na raiz.
5. Toca em **Commit changes**.

> Se o repositório já existe (atualização), sobe os arquivos por cima dos
> antigos do mesmo jeito (**Add file → Upload files**) e confirma o commit.
> O `config.js` com o endereço da tua ponte pode ficar como está.

## Passo 2 — Ligar o GitHub Pages (a tela do jogo no ar)

1. No repositório, vai em **Settings → Pages**.
2. Em **Build and deployment → Source**, escolhe **Deploy from a branch**.
3. Em **Branch**, escolhe a branch do repositório e a pasta **/ (root)**.
   Toca em **Save**.
4. Espera 1–2 minutos. O endereço do jogo vai ser:
   `https://netmundo.github.io/jogo-da-faca/`
5. Abre esse endereço no celular: o jogo já abre igual ao do Muse e o
   botão **Teste** já funciona. Pra conectar na live de verdade, falta a
   ponte (passo 3).

## Passo 3 — Hospedar a ponte de graça (Render)

1. Cria uma conta gratuita em **render.com** entrando com o GitHub
   (**Sign in with GitHub**) e autoriza o acesso ao repositório `jogo-da-faca`.
2. No painel do Render: **New → Blueprint** e escolhe o repositório
   `jogo-da-faca`. O arquivo `ponte/render.yaml` já configura tudo sozinho
   (serviço gratuito chamado `jogo-da-faca-ponte`).
3. Toca em **Apply** e espera o deploy terminar (alguns minutos).
4. O endereço da ponte aparece no topo da página do serviço, algo como:
   `https://jogo-da-faca-ponte.onrender.com`
   Abre esse endereço no navegador: tem que aparecer
   `{"ok":true,"servico":"ponte do Jogo da Faca",...}`.

> No plano gratuito o Render "dorme" a ponte depois de uns 15 minutos
> sem uso. Na primeira conexão do dia ela pode demorar ~1 minuto pra
> acordar — abre o endereço da ponte no navegador um pouquinho antes da
> live pra ela já estar acordada.

## Passo 4 — Colar o endereço da ponte no jogo

1. No GitHub, abre o arquivo **`config.js`** do repositório e toca no
   lápis pra editar.
2. Na linha `window.PONTE_URL = "";` cola o endereço da tua ponte entre
   as aspas, assim:
   `window.PONTE_URL = "https://jogo-da-faca-ponte.onrender.com";`
   (é o **único** lugar que precisa editar — sem barra no final)
3. **Commit changes**. Em 1–2 minutos o jogo já conecta na live.

## Passo 5 — Adicionar à tela inicial do celular

1. Abre `https://netmundo.github.io/jogo-da-faca/` no **Chrome** do celular.
2. Menu **⋮ → Adicionar à tela inicial** (ou **Instalar app**, se aparecer).
3. Pronto: o Jogo da Faca vira um ícone na tela inicial e abre em tela
   cheia, como aplicativo.

## Passo 6 — Usar na live

1. No TikTok: **LIVE → Mobile gaming** e escolhe o Jogo da Faca da tela
   inicial pra ele aparecer na live.
2. Abre o jogo, confere teu **@** nos ajustes (o ícone de ajustes da
   barra de baixo; já vem `@railson4m` preenchido, dá pra trocar — sem
   senha) e toca em **Conectar na live**.
3. Se tu ainda não estiver ao vivo, o jogo fica **ESPERANDO A LIVE** e
   conecta sozinho quando a live aparecer.
4. Pra testar antes, coloca o @ de qualquer pessoa que esteja em live
   pública — o jogo reage à live dela. Depois volta pro teu @.
5. Toca no olhinho pra esconder os controles durante a live; o botão de
   ajuda (o **?**) explica tudo dentro do próprio jogo.

---

## Problemas comuns

- **"Falta o endereço da ponte"** → o passo 4 ainda não foi feito, ou o
  GitHub Pages ainda não atualizou (espera 2 min e recarrega).
- **Conectou mas ninguém entra na fila** → confere se o @ nos ajustes é o
  da live que está no ar e se "Comentário entra na fila" / "Follow entra
  na fila" estão ligados nos ajustes.
- **A primeira conexão demora** → é a ponte acordando no plano gratuito
  (passo 3). Abre o endereço dela antes da live.
- **A consulta não enxerga minha conta** → acontece com conta
  privada/regional. Não quer dizer que o @ esteja errado: entra na live
  primeiro que o jogo conecta quando a sala aparecer.
- **A tela abriu na versão antiga** → fecha e abre o jogo de novo; a
  página nova substitui a antiga sozinha quando há internet.

Feito com o Ted
