# Mira Certeira 🤠🎯

Jogo de tiro do Velho Oeste, pensado pra tela **deitada** (landscape):
bandidos aparecem atrás de caixas e barris e você toca neles pra atirar
antes que atirem em você. Visitante joga sem conta; quem faz login envia a
pontuação pro **ranking global**.

Stack grátis, sem cartão: **Cloudflare Pages** (hospedagem + API em Pages
Functions) + **Neon** (banco Postgres). Sistema separado, com banco, login
e repositório próprios.

## Estrutura

- `public/` — o jogo (HTML/CSS/JS, canvas, PWA instalável)
  - `index.html`, `styles.css`, `game.js`, `manifest.webmanifest`, `sw.js`, `icons/`
- `functions/api/[[path]].js` — API: cadastro, login, conta, pontuação, ranking
- `functions/_lib.js` — senha (PBKDF2), sessão (JWT), validações anti-abuso
- `schema.sql` — tabelas `users` e `scores` + índices
- `tests/` — testes do que roda sem banco (`npm test`)

## Rodar local

```bash
npm install
npm test                      # validações, hash e JWT
npm run dev                   # wrangler pages dev public (jogo + API)
```

Pra API funcionar local, crie um arquivo `.dev.vars` (não vai pro Git) com:

```
DATABASE_URL=<connection string do Neon>
JWT_SECRET=<texto aleatório longo>
```

Sem `.dev.vars`, o jogo abre e dá pra jogar como visitante; login e
ranking mostram erro de servidor não configurado.

## Publicar (grátis, sem cartão)

1. **Neon**: crie um projeto novo (ex.: `mira-certeira`, região São Paulo),
   abra o SQL Editor e rode o `schema.sql`. Copie a connection string.
2. **GitHub**: crie um repositório novo (ex.: `mira-certeira`) e suba esta pasta.
3. **Cloudflare Pages**: crie um projeto Pages ligado a esse repositório.
   - Build command: `npm install`
   - Build output directory: `public`
4. **Variáveis** (Pages → Settings → Variables and secrets, Production e Preview):
   - `DATABASE_URL` = connection string do Neon deste sistema
   - `JWT_SECRET` = texto aleatório longo, só deste sistema
5. Publique e abra o link `*.pages.dev`: crie sua conta, jogue uma partida
   e confira se a pontuação aparece no ranking.

Nenhum valor secreto fica no código nem neste README — só nas variáveis da
Cloudflare (e no `.dev.vars` local, fora do Git).
