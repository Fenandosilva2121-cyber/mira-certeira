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

O catálogo (home `/`) tem busca, categorias e cards com capa desenhada em
SVG. Nos dois jogos o fluxo é o mesmo: entrada em pé com **Jogar sem
conta / Criar conta / Entrar**, e o pedido pra virar o celular de lado só
aparece depois de tocar em Jogar.

**Pontos da corrida** (recalculados e validados no servidor):
base pela posição final (P1=5000, P2=4200, P3=3600, P4=3000, P5=2500,
P6=2000, P7=1500, P8=1000) + 10 pontos por segundo abaixo de 180s
(teto 1500) + 25 por ultrapassagem (teto 500).

## Estrutura

- `public/index.html`, `portal.css`, `portal.js` — catálogo do portal
- `public/jogos/<slug>/` — cada jogo (HTML/CSS/JS em canvas, sem assets externos)
- `public/shared/conta.js` + `conta.css` — conta única, modais de
  login/cadastro e ranking por jogo, compartilhados por todas as páginas
- `public/manifest.webmanifest`, `sw.js`, `icons/` — PWA do portal
  (a API `/api/` nunca é cacheada)
- `functions/api/[[path]].js` — API: cadastro, login, conta, pontuação, ranking
- `functions/_lib.js` — senha (PBKDF2), sessão (JWT), whitelist de jogos e
  validações anti-abuso por jogo (incl. a fórmula de pontos da corrida)
- `schema.sql` — tabelas `users` e `scores` (com `scores.game`) pra banco novo
- `migration-jogosdaqui.sql` — migração idempotente pro banco que já existe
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
3. Adicione o card no catálogo (`public/index.html`) e os arquivos no
   cache do `public/sw.js` (suba a versão do cache).
