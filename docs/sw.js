const CACHE = 'nba-scout-shell-v3';
const FILES = ['./','./index.html','./site.css','./app.mjs','./data.mjs','./engines.mjs','./official-injuries.mjs',
  './manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES))));
self.addEventListener('activate', event => event.waitUntil(
  caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('nba-scout-shell-')&&key!==CACHE).map(key=>caches.delete(key))))
    .then(()=>self.clients.claim())
));
self.addEventListener('fetch', event => {
  const url=new URL(event.request.url), base=new URL(self.registration.scope);
  if(event.request.method!=='GET'||url.origin!==base.origin||!url.pathname.startsWith(base.pathname)) return;
  if(!FILES.some(file=>new URL(file,base).pathname===url.pathname) && event.request.mode!=='navigate') return;
  event.respondWith(fetch(event.request).then(response=>{
    if(response.ok) {
      const copy=response.clone();
      event.waitUntil(caches.open(CACHE).then(cache=>cache.put(event.request,copy)).catch(()=>{}));
    }
    return response;
  }).catch(async()=>await caches.match(event.request) ??
    (event.request.mode==='navigate'?await caches.match(new URL('./',base).href):null) ??
    new Response('Hors ligne',{status:503})));
});
