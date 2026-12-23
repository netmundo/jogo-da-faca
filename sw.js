// Service worker da galeria Jogos Live: guarda as telas para abrir
// rápido e funcionar como aplicativo instalado. A live precisa de internet.
const CACHE = "jogos-live-v10";
const ARQUIVOS = ["./", "./index.html", "./faca/", "./faca/index.html",
  "./impressora/", "./impressora/index.html", "./cubo/", "./cubo/index.html",
  "./corrida/", "./corrida/index.html",
  "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) =>
    Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  // config.js sempre da rede, para a troca do endereço da ponte valer na hora.
  if (e.request.url.includes("config.js")) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
