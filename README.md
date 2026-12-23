# Jogos Live — Live TikTok 🎮

Galeria com **três jogos interativos** pra live do TikTok, numa página só:
**https://netmundo.github.io/jogos-live/**

| Jogo | Endereço | Como funciona |
|---|---|---|
| 🔪 **Jogo da Faca** | `/faca/` | A faca corta em pixels e revela a foto de quem participa. Comentário corta 32×32, follow 40×40, presente fura a fila e corta mais fino (até 144×144, faca dourada a partir de 100 moedas). No final a foto aparece **nítida**. Sem comentários, a faca para na última foto. |
| 🖨️ **Jogo da Impressora** | `/impressora/` | O papel sai da impressora já revelando a foto **normal e nítida**. Comentário imprime **preto e branco**, follow com cor parcial, presente **colorido** furando a fila (presente grande deixa a impressora dourada). |
| 🧩 **Jogo do Cubo Mágico** | `/cubo/` | Duas mãos montam o cubo 3D e a face vira a foto de quem participou. Comentário monta **preto e branco**, follow cor parcial, presente **colorido** mais rápido furando a fila (presente grande deixa o cubo dourado). |

Nos três: fila de próximos participantes, prateleira de fotos reveladas,
contadores de espectadores e curtidas, corações nas curtidas, modo
**Teste**, ajustes com o **@railson4m** já preenchido (dá pra trocar, sem
senha), trava de tela acesa e olhinho pra esconder os controles na live.
O botão **‹ Galeria** volta pra escolha do jogo.

## Um servidor só pros três jogos

São duas partes, e as duas são de graça:

| Parte | O que é | Onde fica |
|---|---|---|
| **A galeria e os jogos** (este repositório) | As páginas que tu abre no celular | GitHub Pages |
| **A ponte** (pasta `ponte/`) | Servidorzinho que entra na live e repassa comentários, follows, presentes e curtidas pros três jogos | No notebook do Railson (kit `ponte-notebook`), exposta pelo túnel gratuito da Cloudflare |

> Por que precisa da ponte? O GitHub Pages só guarda as páginas e não roda
> servidor, e o navegador do celular não consegue entrar sozinho na sala
> da live. A ponte faz isso **sem senha e sem chave** — ela só lê o que
> acontece na live pública. **É a mesma ponte pros três jogos**: liga uma
> vez e qualquer jogo da galeria conecta.

## Ritual antes de cada live

1. No notebook (Lenovo com Linux Mint), abre o terminal na pasta do kit
   `ponte-notebook` e roda **`./ligar.sh`**. Deixa o notebook na tomada e a
   janela do terminal aberta durante a live.
2. O script mostra um endereço `https://....trycloudflare.com` — **manda
   esse endereço pro Ted no chat**. Ele cola no `config.js` (é o único
   lugar que muda; o endereço do túnel muda a cada início) e confirma.
3. No celular, abre **https://netmundo.github.io/jogos-live/** — o selinho
   no topo mostra **"Ponte ligada ✓"** quando está tudo certo. Escolhe o
   jogo, confere o @ nos ajustes e toca em **Conectar na live**.
4. No TikTok: **LIVE → Jogos mobile**, escolhe um jogo **vertical**
   (ex.: Wordscapes) pra live sair em retrato sem faixa preta, começa a
   live, aceita compartilhar a tela e abre o jogo em tela cheia.
5. Pra trocar de jogo no meio da live: **‹ Galeria** e toca no outro jogo.
   A ponte continua ligada, não precisa religar nada.

## Adicionar à tela inicial do celular

1. Abre **https://netmundo.github.io/jogos-live/** no **Chrome** do celular.
2. Menu **⋮ → Adicionar à tela inicial** (ou **Instalar app**).
3. Pronto: **Jogos Live** vira um ícone e abre em tela cheia. (O atalho
   antigo do Jogo da Faca pode apagar — o endereço mudou com a renomeação
   do repositório de `jogo-da-faca` pra `jogos-live`.)

## Estrutura do repositório

```
index.html            galeria (escolha do jogo + status da ponte)
config.js             endereço da ponte (window.PONTE_URL) — único arquivo que muda por live
faca/index.html       Jogo da Faca
impressora/index.html Jogo da Impressora
cubo/index.html       Jogo do Cubo Mágico
ponte/server.js       a ponte (um servidor pros três jogos)
icons/                ícones do aplicativo
manifest.webmanifest  manifesto do app instalável
sw.js                 service worker (abertura rápida)
```

## Problemas comuns

- **"Ponte desligada" na galeria** → o `./ligar.sh` não está rodando no
  notebook, ou o endereço do túnel mudou e o `config.js` ainda está com o
  antigo. Roda o script e manda o endereço novo pro Ted.
- **Conectou mas ninguém entra na fila** → confere se o @ nos ajustes é o
  da live que está no ar e se "Comentário entra na fila" / "Follow entra
  na fila" estão ligados.
- **A imagem fica em cima com faixa preta embaixo pros espectadores** →
  na hora de começar a live em Jogos mobile, escolhe um jogo vertical
  (ex.: Wordscapes) ou a orientação Retrato/Vertical.
- **A tela do celular apaga na live** → o jogo tem trava de tela acesa ao
  conectar/testar; mesmo assim deixa o celular na tomada e desliga a
  economia de energia durante a live.
- **Só quero testar** → botão **Teste** em qualquer jogo funciona sem
  ponte e sem live.
