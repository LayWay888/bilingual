// Saves the whole app on the phone so it opens with no internet.
// Change VERSION whenever any file changes, so phones pick up the update.
const VERSION = '2027-01-02.4';
const CACHE = 'bilingual-' + VERSION;
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'listen.js', 'progress.js', 'listen.json', 'sentences.json', 'audio/higher.json', 'audio/highest.json', 'fsrs.js', 'gaps.js', 'manifest.webmanifest',
  'cards/hsk1.json', 'cards/hsk2.json', 'cards/hsk3.json', 'cards/hsk4.json', 'cards/hsk5.json', 'cards/hsk6.json', 'cards/hsk7.json', 'cards/niche.json', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

// The recordings are large and rarely change, so they are kept separately and only
// downloaded again when AUDIO_VERSION changes. A new file in SOUNDS is fetched on its own.
// Listening and the words above HSK 4 are bigger still, so the app saves those into the same cache when asked.
const AUDIO_VERSION = 1, AUDIO = 'bilingual-audio-' + AUDIO_VERSION;
const SOUNDS = ['audio/clips.json', 'audio/clips.bin', 'audio/more.json', 'audio/more.bin'];
const fill = async (name, files) => (await caches.open(name)).addAll(files.map(f => new Request(f, { cache: 'reload' })));

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await fill(CACHE, FILES);
    const have = (await (await caches.open(AUDIO)).keys()).map(r => new URL(r.url).pathname);
    const missing = SOUNDS.filter(f => !have.some(p => p.endsWith('/' + f)));
    if (missing.length) await fill(AUDIO, missing);
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('bilingual-') && k !== CACHE && k !== AUDIO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    for (const name of [CACHE, AUDIO]) {
      const hit = await (await caches.open(name)).match(e.request, { ignoreSearch: true });
      if (hit) return hit;
    }
    return fetch(e.request);
  })());
});
