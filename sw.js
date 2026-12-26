// Mode hors ligne : l'app et les données en « réseau d'abord », les pages de catalogue en « cache d'abord »
const SHELL = "catalogue-shell-v4";
const IMAGES = "catalogue-images";
const SHELL_FILES = [
  "./", "index.html", "manifest.webmanifest", "data/catalogues.js",
  "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/favicon-32.png",
];
const IMAGE_HOSTS = ["content-media.bonial.biz", "fr-fr-media-publications.shopfully.cloud"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("catalogue-shell-") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) e.respondWith(networkFirst(req, e));
  else if (IMAGE_HOSTS.includes(url.hostname)) e.respondWith(cacheFirst(req));
});

async function networkFirst(req, e) {
  const cache = await caches.open(SHELL);
  // Le téléchargement continue même si on a déjà servi le cache, et prévient la page une fois fini
  let late = false;
  const network = fetch(req).then(async res => {
    if (res.ok) {
      await cache.put(req, res.clone());
      if (late && req.url.endsWith("data/catalogues.js"))
        for (const c of await self.clients.matchAll()) c.postMessage("data-updated");
    }
    return res;
  });
  e.waitUntil(network.catch(() => {}));
  try {
    // Au-delà de 6 s (réseau très lent), on sert la dernière version enregistrée
    return await Promise.race([
      network,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 6000)),
    ]);
  } catch {
    late = true;
    const hit = await cache.match(req, { ignoreSearch: true })
      || (req.mode === "navigate" && await cache.match("index.html"));
    return hit || Response.error();
  }
}

// Bonial renvoie un en-tête CORS invalide (« *, * ») : ses images sont prises en mode opaque
function fetchImage(url) {
  return fetch(url, { mode: new URL(url).hostname === "content-media.bonial.biz" ? "no-cors" : "cors" });
}

async function cacheFirst(req) {
  const cache = await caches.open(IMAGES);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const res = await fetchImage(req.url);
    if (res.ok || res.type === "opaque") cache.put(req.url, res.clone());
    return res;
  } catch {
    // Mise en cache impossible : on laisse passer la requête d'origine pour ne jamais casser l'image
    return fetch(req);
  }
}
