# JogosDaqui 🎮

Portal de jogos estilo loja: **vários jogos num link só**, com **conta
única** do jogador e **ranking separado por jogo**. Visitante joga sem
conta; quem faz login envia a pontuação pro ranking daquele jogo.

Stack grátis, sem cartão: **Cloudflare Pages** (hospedagem + API em Pages
Functions) + **Neon** (banco Postgres).

## Jogos

| Jogo | Rota | Slug no ranking |
| --- | --- | --- |
| 🎯 Mira Certeira (tiro, Velho Oeste) | `/jogos/mira-certeira/` | `mira-certeira` |
| 🏎️ Velocidade Máxima (corrida pseudo-3D) | `/jogos/velocidade-maxima/` | `velocidade-maxima` |
| 🌳 Floresta Aberta (mundo aberto 3D) | `/jogos/floresta-aberta/` | `floresta-aberta` |

O catálogo (home `/`) tem busca, categorias (Tiro/Corrida/Aventura) e cards
com capa desenhada em SVG. Nos três jogos o fluxo é o mesmo: entrada em pé
com **Jogar sem conta / Criar conta / Entrar**, e o pedido pra virar o
celular de lado só aparece depois de tocar em Jogar.

**Floresta Aberta** é um mundo aberto 3D (Three.js via CDN cdnjs, com
mensagem clara se a biblioteca não carregar; o service worker guarda a
biblioteca em cache na primeira visita com rede). Rio com ponte, aldeia
indígena, posto da polícia ambiental, acampamento madeireiro com caminhão,
área de replantio, animais, ciclo dia/noite e minimapa. Na entrada a
pessoa escolhe o personagem — madeireiro ilegal, polícia ambiental, índio
ou onça-pintada — cada um com missão de 3 objetivos e depois modo livre.
Controles: joystick virtual + arrastar pra olhar + botões correr/pular/ação
no celular; WASD + mouse no PC. Qualidade adaptativa (Automática/Alta/
Baixa na pausa): em aparelho fraco reduz resolução e desliga sombras, e se
o FPS cair o modo Automático reduz sozinho.

**Pontos da corrida** (recalculados e validados no servidor):
base pela posição final (P1=5000, P2=4200, P3=3600, P4=3000, P5=2500,
P6=2000, P7=1500, P8=1000) + 10 pontos por segundo abaixo de 180s
(teto 1500) + 25 por ultrapassagem (teto 500).

**Pontos da Floresta Aberta** (recalculados no servidor a partir da
contagem de cada ação): árvore derrubada 40, tora entregue 80, prisão 120,
animal libertado 100, muda plantada 50, açaí colhido 30, animal curado 90,
invasor espantado 70, caça 110, beber água 20 — mais 150 por objetivo da
missão concluído e 500 de bônus ao completar os 3 objetivos. Cada
personagem só pontua nas ações do próprio papel, os objetivos são
conferidos contra as contagens e há teto de ações por tempo de sessão.
A pontuação é enviada ao completar a missão e/ou ao encerrar a sessão
(botão 🏁); continuar explorando depois pode enviar de novo se crescer.
Mapeamento nas colunas de `scores`: `wave` = personagem (1 madeireiro,
2 polícia, 3 índio, 4 onça), `shots`/`kills` = ações totais,
`hits` = objetivos concluídos, `headshots` = 1 se completou a missão.

## Estrutura

- `public/index.html`, `portal.css`, `portal.js` — catálogo do portal
- `public/jogos/<slug>/` — cada jogo (HTML/CSS/JS; Mira Certeira e
  Velocidade Máxima em canvas sem assets externos, Floresta Aberta em
  Three.js via CDN)
- `public/shared/conta.js` + `conta.css` — conta única, modais de
  login/cadastro e ranking por jogo, compartilhados por todas as páginas
- `public/manifest.webmanifest`, `sw.js`, `icons/` — PWA do portal
  (a API `/api/` nunca é cacheada)
- `functions/api/[[path]].js` — API: cadastro, login, conta, pontuação, ranking
- `functions/_lib.js` — senha (PBKDF2), sessão (JWT), whitelist de jogos e
  validações anti-abuso por jogo (incl. a fórmula de pontos da corrida)
- `schema.sql` — tabelas `users` e `scores` (com `scores.game`) pra banco novo
- `migration-jogosdaqui.sql` — migração idempotente pro banco que já existe
- `migration-floresta-aberta.sql` — idem, libera o slug `floresta-aberta`
- `tests/` — testes do que roda sem banco (`npm test`)

## API

- `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout`
- `GET /api/me` — conta + melhor pontuação/posição **por jogo** (`porJogo`)
  + histórico (campos legados `best`/`pos` = Mira Certeira)
- `POST /api/scores` — `{ game, ... }`; sem `game`, vale `mira-certeira`
  (compatível com o que já estava no ar)
- `GET /api/ranking?game=<slug>` — top 50 daquele jogo + minha posição
  (sem `game`, default `mira-certeira`)

## Rodar local

```bash
npm install
npm test                      # validações por jogo, fórmula, hash e JWT
npm run dev                   # wrangler pages dev public (portal + API)
```

Pra API funcionar local, crie um arquivo `.dev.vars` (não vai pro Git) com:

```
DATABASE_URL=<redacted>
JWT_SECRET=<redacted>
```

Sem `.dev.vars`, o portal e os jogos abrem e dá pra jogar como visitante;
login e ranking mostram erro de servidor não configurado.

## Publicar (grátis, sem cartão)

O **mesmo repositório** alimenta dois projetos Cloudflare Pages, os dois
com build `npm install` e output `public`:

1. **Banco (Neon)**:
   - Banco **novo**: rode o `schema.sql` no SQL Editor.
   - Banco **que já existe** (o do Mira Certeira no ar): rode o
     `migration-jogosdaqui.sql` — ele adiciona `scores.game` com default
     `mira-certeira`, a whitelist de slugs, os índices por jogo e solta a
     trava antiga `kills <= hits` (na corrida, `kills` guarda
     ultrapassagens). É idempotente e não apaga nada.
   - Banco **do portal já no ar** (dois jogos): antes de publicar o
     terceiro jogo, rode o `migration-floresta-aberta.sql` — ele recria a
     constraint `scores_game_check` incluindo `floresta-aberta`.
     Idempotente, não apaga nada. **Ordem importa:** migração primeiro,
     deploy do código depois.
2. **Projeto `jogosdaqui`** (link novo do portal): Pages ligado a este
   repositório, variáveis `DATABASE_URL` e `JWT_SECRET` em Production e
   Preview.
3. **Projeto `mira-certeira`** (link antigo): continua ligado ao mesmo
   repositório e passa a abrir o portal, com o Mira Certeira dentro dele.
   Use o **mesmo** `DATABASE_URL` e o **mesmo** `JWT_SECRET` nos dois
   projetos — é isso que faz a conta e a sessão serem as mesmas nos dois
   links.

Nenhum valor secreto fica no código nem neste README — só nas variáveis da
Cloudflare (e no `.dev.vars` local, fora do Git).

## Adicionar um jogo novo

1. Crie `public/jogos/<slug>/` (index/styles/game) usando
   `/shared/conta.js` pra conta e ranking.
2. Adicione o slug na whitelist `JOGOS` de `functions/_lib.js`, a validação
   de pontuação dele e o slug no CHECK de `scores.game` (schema + migração).
3. Adicione o card no catálogo (`public/index.html`), a aba em
   `public/shared/conta.js` (`JOGOS`) e os arquivos no cache do
   `public/sw.js` (suba a versão do cache).
4. Gere a migração do slug novo (recriar `scores_game_check`) e rode no
   Neon **antes** do deploy.
