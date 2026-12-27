// Service worker do portal JogosDaqui: guarda o catálogo e os jogos pra
// abrir rápido/instalar. A API (/api/) nunca é cacheada — conta e ranking
// sempre vêm do servidor. O WebSocket do Labirinto Online também não passa
// por aqui (service worker só intercepta HTTP). A biblioteca Three.js
// (CDN, Floresta Aberta e Labirinto Online) entra no cache em runtime na
// primeira visita com rede.
const CACHE = "jogosdaqui-v8";
const ARQUIVOS = [
  "/", "/index.html", "/portal.css", "/portal.js",
  "/shared/conta.css", "/shared/conta.js",
  "/jogos/mira-certeira/", "/jogos/mira-certeira/index.html",
  "/jogos/mira-certeira/styles.css", "/jogos/mira-certeira/game.js",
  "/jogos/mira-certeira/icons/icon-192.png", "/jogos/mira-certeira/icons/icon-512.png",
  "/jogos/velocidade-maxima/", "/jogos/velocidade-maxima/index.html",
  "/jogos/velocidade-maxima/styles.css", "/jogos/velocidade-maxima/game.js",
  "/jogos/floresta-aberta/", "/jogos/floresta-aberta/index.html",
  "/jogos/floresta-aberta/styles.css", "/jogos/floresta-aberta/game.js",
  "/jogos/labirinto-online/", "/jogos/labirinto-online/index.html",
  "/jogos/labirinto-online/styles.css", "/jogos/labirinto-online/game.js",
  "/jogos/labirinto-online/labirinto.js", "/jogos/labirinto-online/movimento.js",
  "/jogos/tiro-no-predio/", "/jogos/tiro-no-predio/index.html",
  "/jogos/tiro-no-predio/styles.css", "/jogos/tiro-no-predio/game.js",
  "/jogos/tiro-no-predio/predio.js",
  "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((chaves) => Promise.all(chaves.filter((c) => c !== CACHE).map((c) => caches.delete(c))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.startsWith("/api/")) return;
  e.respondWith(
    fetch(e.request)
      .then((resp) => {
        const copia = resp.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copia));
        return resp;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then((r) => r || caches.match("/index.html")))
  );
});
