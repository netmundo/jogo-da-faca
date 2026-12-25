// Service worker da galeria Jogos Live: guarda as telas para abrir
// rápido e funcionar como aplicativo instalado. A live precisa de internet.
const CACHE = "jogos-live-v15";
const ARQUIVOS = ["./", "./index.html", "./faca/", "./faca/index.html",
  "./impressora/", "./impressora/index.html", "./cubo/", "./cubo/index.html",
  "./corrida/", "./corrida/index.html",
  "./menina-x-menino/", "./menina-x-menino/index.html",
  "./certificado/", "./certificado/index.html",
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
  const url = new URL(e.request.url);
  // NUNCA guardar nem reaproveitar resposta da ponte (outra origem:
  // /health, /poll, /avatar) nem do config.js: status e endereço têm
  // que vir sempre da rede, senão o selinho mostra "ponte ligada"
  // com o notebook desligado, reaproveitando a resposta velha.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/config.js")) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) {
        const copia = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copia));
      }
      return r;
    }).catch(() => caches.match(e.request))
  );
});
