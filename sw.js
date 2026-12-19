const CACHE='above-stage-portable-b6c80b4aaf42';
const ASSETS=['style.css?v=b6c80b4aaf42','app.js?v=b6c80b4aaf42','wake.js?v=b6c80b4aaf42','theme-init.js','pitch.js','manifest.webmanifest','icon-192.png','icon-512.png','abme-isotipo.png','abme-appicon.png','fonts/poppins-regular.ttf','fonts/poppins-bold.ttf'];
const ownAssets=new Set(ASSETS.map(asset=>new URL(asset,self.registration.scope).href));
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('above-stage-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{if(event.request.method!=='GET'||!ownAssets.has(event.request.url))return;event.respondWith(fetch(event.request).catch(()=>caches.match(event.request).then(r=>r||Response.error())));});
