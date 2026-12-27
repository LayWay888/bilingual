'use strict';
/* Bilingual: HSK flashcards. Everything runs and is saved on this device. */
const { fsrs, createEmptyCard, Rating, State } = window.FSRS;
const LEVEL_FILES = ['hsk1', 'hsk2', 'hsk3', 'hsk4', 'niche'].map(n => `cards/${n}.json`);
const DAY = 864e5;
const NEW_DAY_HOUR = 4;               // a study day starts at 4 am, not midnight
const scheduler = fsrs({ request_retention: 0.9, maximum_interval: 365, enable_fuzz: true });
const RATES = [
  { r: Rating.Again, name: 'Unknown' }, { r: Rating.Hard, name: 'Hard' },
  { r: Rating.Good, name: 'Good', cls: 'good' }, { r: Rating.Easy, name: 'Easy' }];

const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------- storage ---------- */
let db;
const openDb = () => new Promise((ok, no) => {
  const q = indexedDB.open('bilingual', 1);
  q.onupgradeneeded = () => {
    q.result.createObjectStore('cards');
    q.result.createObjectStore('meta');
    q.result.createObjectStore('log', { autoIncrement: true });
  };
  q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
});
// Runs several writes as one, so a review is saved whole or not at all.
const write = fn => new Promise((ok, no) => {
  const t = db.transaction(['cards', 'meta', 'log'], 'readwrite');
  let out; fn(n => t.objectStore(n), v => { out = v; });
  t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error);
});
const readAll = store => new Promise((ok, no) => {
  const out = new Map(), q = db.transaction(store).objectStore(store).openCursor();
  q.onsuccess = () => { const c = q.result; if (c) { out.set(c.key, c.value); c.continue(); } else ok(out); };
  q.onerror = () => no(q.error);
});

/* ---------- state ---------- */
let levels = [], byId = new Map(), progress = new Map();
let meta = { newPerDay: 10, day: '', newToday: 0, doneToday: 0, flags: {}, lastBackup: 0, firstUse: 0 };
const dayStart = (d = new Date()) => { const x = new Date(d); if (x.getHours() < NEW_DAY_HOUR) x.setDate(x.getDate() - 1); x.setHours(NEW_DAY_HOUR, 0, 0, 0); return x; };
const dayEnd = () => { const x = dayStart(); x.setDate(x.getDate() + 1); return x; };
const dayKey = () => { const d = dayStart(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
function rollDay() { if (meta.day !== dayKey()) { meta.day = dayKey(); meta.newToday = 0; meta.doneToday = 0; } }

/* ---------- choosing cards ---------- */
// A sentence is only introduced once its character or word has been learned.
const unlocked = c => c.t !== 'phrase' || progress.get(c.of)?.state === State.Review;
function pile(cards) {
  rollDay();
  const now = Date.now(), end = dayEnd().getTime(), learning = [], review = [], fresh = [];
  for (const c of cards) {
    const p = progress.get(c.id);
    if (!p) { if (unlocked(c)) fresh.push(c); }
    else if (p.state === State.Learning || p.state === State.Relearning) { if (+p.due < end) learning.push(c); }
    else if (+p.due < end) review.push(c);
  }
  const by = (a, b) => progress.get(a.id).due - progress.get(b.id).due;
  learning.sort(by); review.sort(by);
  const room = Math.max(0, meta.newPerDay - meta.newToday);
  return { now, learning, review, fresh: fresh.slice(0, room), total: learning.length + review.length + Math.min(room, fresh.length) };
}
function nextCard(cards, lastId) {
  const p = pile(cards);
  const ready = p.learning.filter(c => +progress.get(c.id).due <= p.now);
  if (ready.length) return ready[0];
  // Mix new cards in among reviews, one in every four.
  if (p.fresh.length && (!p.review.length || meta.doneToday % 4 === 3)) return p.fresh[0];
  if (p.review.length) return p.review[0];
  // Nothing else left: bring a card you are still learning forward rather than make you wait.
  return p.learning.find(c => c.id !== lastId) || p.learning[0] || null;
}
const allCards = () => levels.flatMap(l => l.decks.flatMap(d => d.cards));

/* ---------- small helpers ---------- */
function gap(due, now) {
  const ms = due - now, m = Math.max(1, Math.round(ms / 6e4));
  if (m < 60) return `${m} min`;
  if (ms < DAY) return plural(Math.round(ms / 36e5), 'hour');
  const d = Math.round(ms / DAY);
  if (d < 31) return plural(d, 'day');
  if (d < 350) return plural(Math.round(d / 30.4), 'month');
  return '1 year';
}
let toastTimer;
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); }
// Recordings by native speakers. They load once, then play with no internet.
let clips = null, clipIndex = {}, clipUrl;
const player = new Audio();
const loadClips = () => Promise.all([fetch('audio/clips.json').then(r => r.json()), fetch('audio/clips.bin').then(r => r.blob())])
  .then(([i, b]) => { clipIndex = i; clips = b; }).catch(() => {});
function playClip(key) {
  const at = clips && clipIndex[key]; if (!at) return false;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  URL.revokeObjectURL(clipUrl); clipUrl = URL.createObjectURL(clips.slice(at[0], at[0] + at[1], 'audio/mpeg'));
  player.src = clipUrl; player.play().catch(() => toast('Tap again to hear it'));
  return true;
}
function speak(text) {               // the phone's own Chinese voice
  if (!('speechSynthesis' in window)) return toast('This browser has no Chinese voice');
  player.pause();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'zh-CN'; u.rate = 0.85;
  const v = speechSynthesis.getVoices().find(v => /^zh[-_](CN|Hans)/i.test(v.lang)); if (v) u.voice = v;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}
function say(c, what) {
  const k = c.id.slice(2);
  if (c.t !== 'char') return speak(c.zh);
  if (what === 'word') return playClip('w-' + k) || speak(c.w[0]);
  // Characters with no tone of their own, such as 么, are heard inside their word.
  return playClip('c-' + k) || playClip('w-' + k) || speak(c.w[0]);
}
const SPEAKER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/></svg>';
const GRID = '<svg viewBox="0 0 100 100" aria-hidden="true"><line x1="50" y1="0" x2="50" y2="100"/><line x1="0" y1="50" x2="100" y2="50"/></svg>';

/* ---------- home ---------- */
let view = 'home', openLevel, offlineNote = '';
const isKnown = c => progress.get(c.id)?.state === State.Review;
function home() {
  view = 'home'; session = null;
  if (openLevel === undefined) openLevel = (levels.find(l => l.decks.some(d => d.cards.some(c => !isKnown(c)))) || levels[0]).id;
  const p = pile(allCards());
  const parts = [];
  if (p.review.length + p.learning.length) parts.push(`${p.review.length + p.learning.length} to review`);
  if (p.fresh.length) parts.push(`${p.fresh.length} new`);
  const seen = progress.size > 0;
  const stale = seen && Date.now() - (meta.lastBackup || meta.firstUse) > 7 * DAY;
  app.innerHTML = `<div class="page">
    <header class="top"><h1>Bilingual</h1><button class="text-btn" data-go="settings">Settings</button></header>
    <section class="today">
      <p class="count">${p.total ? plural(p.total, 'card') + ' for today' : 'All done for today'}</p>
      <p class="detail">${p.total ? parts.join(', ') : `${plural(meta.doneToday, 'review')} finished. New cards arrive tomorrow.`}</p>
      <button class="primary" data-study="all" ${p.total ? '' : 'disabled'}>${p.total ? 'Study' : 'Nothing due'}</button>
    </section>
    ${levels.map(l => {
      const cs = l.decks.flatMap(d => d.cards), known = cs.filter(isKnown).length, open = openLevel === l.id;
      return `<section class="level"><button class="level-head" data-level="${l.id}" aria-expanded="${open}"><h2>${esc(l.level)}</h2><span>${known} of ${cs.length} learned</span></button>
      ${open ? `<div class="decks">${l.decks.map(d => {
        const k = d.cards.filter(isKnown).length, t = pile(d.cards).total;
        return `<button class="deck" data-study="${d.id}"><span class="name">${esc(d.name)}<small><i style="transform:scaleX(${k / d.cards.length})"></i></small></span><span class="due">${t ? plural(t, 'card') : k === d.cards.length ? 'Learned' : 'Done today'}</span></button>`;
      }).join('')}</div>` : ''}</section>`;
    }).join('')}
    <p class="note" id="offline">${offlineNote}</p>
    ${stale ? `<p class="note">Your progress is only saved on this phone. <button data-act="backup">Back it up now</button></p>` : ''}
  </div>`;
  scrollTo(0, 0);
}

/* ---------- study ---------- */
let session = null;
function study(id) {
  const cards = id === 'all' ? allCards() : levels.flatMap(l => l.decks).find(d => d.id === id).cards;
  view = 'study'; session = { cards, card: null, shown: false, done: 0, undo: null };
  advance();
}
function advance(lastId) { session.card = nextCard(session.cards, lastId); session.shown = false; session.options = null; draw(true); }
function draw(entering) {
  const s = session, c = s.card, left = pile(s.cards).total;
  const bar = `<div class="bar"><button class="text-btn" data-go="home">Close</button>
    <div class="track" role="progressbar" aria-label="Session progress" aria-valuemin="0" aria-valuemax="${s.done + left}" aria-valuenow="${s.done}"><i style="transform:scaleX(${s.done + left ? s.done / (s.done + left) : 1})"></i></div>
    <span class="left" aria-label="${left} left">${left}</span></div>`;
  if (!c) {
    app.innerHTML = `<div class="study">${bar}<div class="done"><h2>That's everything for now</h2><p>${plural(s.done, 'review')} in this session.</p></div>
      <div class="foot"><button class="primary" data-go="home">Back to decks</button><div class="tools"><button class="text-btn" data-act="undo" ${s.undo ? '' : 'hidden'}>Undo</button></div></div></div>`;
    return;
  }
  const speaker = (act, label) => `<button class="say" data-act="${act}" aria-label="${label}">${SPEAKER}</button>`;
  const char = c.t === 'char';
  // Short words sit in a row of practice squares; longer sayings are set as a line of text.
  const zh = char ? `<div class="square">${GRID}<b lang="zh-Hans">${c.zh}</b></div>`
    : c.t === 'word' && c.zh.length <= 4 ? `<div class="squares" lang="zh-Hans" role="img" aria-label="${c.zh}">${[...c.zh].map(x => `<div class="square">${GRID}<b>${x}</b></div>`).join('')}</div>`
    : `<p class="sentence" lang="zh-Hans">${c.zh}</p>`;
  const back = !s.shown ? '' : `<div class="answer">
      <div class="pinyin"><span>${esc(c.py)}</span>${speaker('say', 'Hear it')}</div>
      <p class="meaning">${esc(c.en)}</p>
      ${c.note ? `<p class="usage">${esc(c.note)}</p>` : ''}
      ${c.w ? `<div class="word"><div class="pinyin"><span lang="zh-Hans">${c.w[0]}</span>${speaker('sayword', 'Hear the example word')}</div><p>${esc(c.w[1])}</p><p>${esc(c.w[2])}</p></div>` : ''}</div>`;
  const foot = !s.shown ? '<button class="primary" data-act="flip">Flip</button>'
    : `<div class="rates">${RATES.map(x => `<button class="rate ${x.cls || ''}" data-rate="${x.r}">${x.name}<span>${gap(s.options[x.r].card.due, s.options.now)}</span></button>`).join('')}</div>`;
  const flagged = !!meta.flags[c.id];
  app.innerHTML = `<div class="study">${bar}
    <div class="card ${entering ? 'in' : ''} t-${c.t}"><div class="face">${zh}${back}</div></div>
    <div class="foot">${foot}<div class="tools"><button class="text-btn" data-act="undo" ${s.undo ? '' : 'disabled style="visibility:hidden"'}>Undo</button>
      <button class="text-btn" data-act="flip" ${s.shown ? '' : 'style="visibility:hidden" disabled'}>Flip back</button>
      <button class="text-btn ${flagged ? 'on' : ''}" data-act="flag" aria-pressed="${flagged}">${flagged ? 'Reported' : 'Report a mistake'}</button></div></div></div>`;
}
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let flipping = false;
async function flip() {
  const s = session; if (!s?.card || flipping) return;
  flipping = true;
  const turn = (from, to, ms, easing) => calm.matches || !$('.card')?.animate ? null
    : $('.card').animate([{ transform: `perspective(1100px) rotateY(${from}deg)` }, { transform: `perspective(1100px) rotateY(${to}deg)` }], { duration: ms, easing, fill: 'forwards' }).finished.catch(() => {});
  await turn(0, 90, 130, 'ease-in');
  if (session === s && view === 'study') {
    if (!s.options) {
      const now = new Date();
      // The dates on the buttons are exactly the ones that get saved.
      s.options = scheduler.repeat(progress.get(s.card.id) || createEmptyCard(now), now); s.options.now = now;
    }
    s.shown = !s.shown; draw(false);
    turn(-90, 0, 210, 'cubic-bezier(.2,.8,.2,1)');
  }
  flipping = false;
}
let saving = false;
async function rate(r) {
  const s = session; if (!s?.shown || saving || flipping) return;
  saving = true;
  const id = s.card.id, before = progress.get(id), metaBefore = structuredClone(meta), next = s.options[r];
  rollDay();
  if (!before) meta.newToday++;
  meta.doneToday++; if (!meta.firstUse) meta.firstUse = Date.now();
  try {
    const key = await write((st, out) => {
      st('cards').put(next.card, id); st('meta').put(meta, 'meta');
      st('log').add({ id, rating: r, at: s.options.now, state: next.log.state }).onsuccess = e => out(e.target.result);
    });
    progress.set(id, next.card);
    s.undo = { id, before, meta: metaBefore, key }; s.done++;
    advance(id);
  } catch (e) { meta = metaBefore; toast('Could not save that rating. Try again.'); }
  saving = false;
}
async function undo() {
  const s = session, u = s?.undo; if (!u || saving) return;
  saving = true;
  const flags = meta.flags;
  try {
    await write(st => {
      u.before ? st('cards').put(u.before, u.id) : st('cards').delete(u.id);
      st('log').delete(u.key); st('meta').put({ ...u.meta, flags }, 'meta');
    });
    meta = { ...u.meta, flags };
    u.before ? progress.set(u.id, u.before) : progress.delete(u.id);
    s.undo = null; s.done--; s.card = byId.get(u.id); s.shown = false; s.options = null; draw(true);
  } catch (e) { toast('Could not undo. Try again.'); }
  saving = false;
}
const saveMeta = () => write(st => st('meta').put(meta, 'meta')).catch(() => toast('Could not save that change'));

/* ---------- settings and backup ---------- */
const PACES = [0, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200];
// Simulated with this app's own scheduler: by the second week, each unfamiliar
// card a day means about 7 reviews a day. Each one you already know and rate Easy means up to 2.
function paceNote() {
  const n = meta.newPerDay, f = x => x.toLocaleString('en-AU');
  if (!n) return 'No new cards. You will only see cards that are due for review.';
  const load = `If these are new to you, expect about ${f(n * 7)} reviews a day by the second week.`;
  if (n <= 20) return load;
  return `${load} This pace suits cards you already know and can rate Easy, which need up to ${f(n * 2)}. For unfamiliar characters, 10 to 20 a day is easier to keep up.`;
}
function settings() {
  view = 'settings'; session = null;
  const flags = Object.keys(meta.flags).map(id => byId.get(id)).filter(Boolean);
  const last = meta.lastBackup ? new Date(meta.lastBackup).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never';
  app.innerHTML = `<div class="page">
    <header class="top"><h1>Settings</h1><button class="text-btn" data-go="home">Done</button></header>
    <section class="group"><h2>Study</h2>
      <div class="row"><span id="npd">New cards a day</span><span class="step" role="group" aria-labelledby="npd"><button data-step="down" aria-label="Fewer">−</button><output>${meta.newPerDay}</output><button data-step="up" aria-label="More">+</button></span></div>
      <p id="pace" aria-live="polite">${paceNote()}</p></section>
    <section class="group"><h2>Backup</h2>
      <button class="row" data-act="backup"><span class="link">Back up progress</span><span class="val">Last: ${last}</span></button>
      <button class="row" data-act="restore"><span class="link">Restore from a backup</span></button>
      <p>Your progress lives only on this phone. Deleting the app, or clearing Safari's website data, can erase it. A backup saved to Files brings it back.</p></section>
    <section class="group"><h2>Reported cards</h2>
      ${flags.length ? flags.map(c => `<div class="row flagged"><span lang="zh-Hans">${c.zh}</span><button class="text-btn" data-unflag="${c.id}">Remove</button></div>`).join('') + '<button class="row" data-act="copyflags"><span class="link">Copy the list</span></button>' : '<p>None yet. Tap "Report a mistake" on any card that looks wrong.</p>'}</section>
    <section class="group"><h2>Sources</h2><p>Characters, words and levels follow the official HSK 3.0 syllabus. Niche words are extras from outside it. Scheduling uses the open-source FSRS method (ts-fsrs, MIT licence). Meanings and sentences were written for this app.</p><p>Character and word recordings: <a href="https://github.com/hugolpz/audio-cmn">Audio-CMN</a> by Chen Wang, Yue Tan, Nicolas Vion and Hugo Lopez, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Sentences, and words with no recording, use this phone's own Chinese voice.</p></section>
    <input type="file" accept=".json,application/json" hidden id="file"></div>`;
  $('#file').onchange = e => { const f = e.target.files[0]; if (f) restore(f); };
  scrollTo(0, 0);
}
async function backup() {
  const log = [...(await readAll('log')).values()];
  const data = { app: 'bilingual', version: 1, savedAt: new Date(), meta, cards: Object.fromEntries(progress), log };
  const d = new Date(), name = `Bilingual backup ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  const file = new File([JSON.stringify(data)], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }
  } catch (e) { if (e.name !== 'AbortError') toast('The backup did not save. Try again.'); return; }
  meta.lastBackup = Date.now(); await saveMeta(); toast('Backup saved'); view === 'settings' ? settings() : home();
}
async function restore(file) {
  let d;
  try {
    d = JSON.parse(await file.text());
    if (d.app !== 'bilingual' || typeof d.cards !== 'object' || !d.meta) throw 0;
  } catch (e) { return toast('That file is not a Bilingual backup'); }
  const n = Object.keys(d.cards).length;
  if (progress.size && !confirm(`Replace the progress on this phone with this backup? It holds ${plural(n, 'card')}, saved ${new Date(d.savedAt).toLocaleDateString('en-AU')}.`)) return;
  const fix = c => ({ ...c, due: new Date(c.due), ...(c.last_review ? { last_review: new Date(c.last_review) } : {}) });
  const cards = Object.entries(d.cards).map(([k, c]) => [k, fix(c)]);
  if (cards.some(([, c]) => isNaN(c.due))) return toast('That backup is damaged');
  const m = { ...meta, ...d.meta };
  try {
    await write(st => {
      ['cards', 'log'].forEach(x => st(x).clear());
      cards.forEach(([k, c]) => st('cards').put(c, k));
      (d.log || []).forEach(l => st('log').add({ ...l, at: new Date(l.at) })); st('meta').put(m, 'meta');
    });
    progress = new Map(cards); meta = m; toast(`Restored ${plural(n, 'card')}`); home();
  } catch (e) { toast('The restore did not finish. Nothing was changed.'); }
}

/* ---------- taps and keys ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-go],[data-study],[data-level],[data-act],[data-rate],[data-step],[data-unflag]'); if (!b) return;
  const d = b.dataset;
  if (d.go) return d.go === 'home' ? home() : settings();
  if (d.study) return study(d.study);
  if (d.level) { openLevel = openLevel === d.level ? null : d.level; const y = scrollY; home(); scrollTo(0, y); return; }
  if (d.rate) return rate(+d.rate);
  if (d.step) {
    const n = meta.newPerDay;
    meta.newPerDay = d.step === 'up' ? PACES.find(p => p > n) ?? n : PACES.findLast(p => p < n) ?? n;
    saveMeta(); $('output').textContent = meta.newPerDay; $('#pace').textContent = paceNote(); return;
  }
  if (d.unflag) { delete meta.flags[d.unflag]; saveMeta(); return settings(); }
  const act = {
    flip, undo, backup, say: () => say(session.card), sayword: () => say(session.card, 'word'), restore: () => $('#file').click(),
    flag: () => { const id = session.card.id; meta.flags[id] ? delete meta.flags[id] : meta.flags[id] = Date.now(); saveMeta(); draw(false); },
    copyflags: () => navigator.clipboard.writeText(Object.keys(meta.flags).map(id => byId.get(id)).filter(Boolean).map(c => `${c.zh} | ${c.py} | ${c.en}`).join('\n')).then(() => toast('Copied'), () => toast('Could not copy'))
  }[d.act]; act && act();
});
document.addEventListener('keydown', e => {
  if (view !== 'study' || e.metaKey || e.ctrlKey) return;
  if (session.shown && e.key >= '1' && e.key <= '4') rate(+e.key);
  else if ((e.key === ' ' || e.key === 'Enter') && e.target === document.body) { e.preventDefault(); flip(); }
});
// Coming back the next day should show that day's cards.
document.addEventListener('visibilitychange', () => { if (!document.hidden && db && view === 'home') home(); });

/* ---------- start ---------- */
function offlineStatus() {
  const set = t => { offlineNote = t; const el = $('#offline'); if (el) el.textContent = t; };
  if (!('serviceWorker' in navigator)) return set('This browser cannot save the app for offline use.');
  if (!navigator.serviceWorker.controller) set('Saving the app for offline use (about 13 MB). Keep this open for a moment.');
  navigator.serviceWorker.ready.then(() => { if (offlineNote) { set('Saved. It now works with no internet.'); } });
}
function watchForUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller;
  let reloaded = false;
  // Switch to a new version only from the home screen, never mid-card.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const ready = w => { const go = () => view === 'home' ? w.postMessage('update') : setTimeout(go, 3000); go(); };
    if (reg.waiting && had) ready(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && had) ready(w); }); });
  }).catch(() => {});
}
(async () => {
  try {
    [levels, db] = await Promise.all([Promise.all(LEVEL_FILES.map(f => fetch(f).then(r => r.json()))), openDb()]);
    allCards().forEach(c => byId.set(c.id, c));
    progress = await readAll('cards');
    meta = { ...meta, ...(await readAll('meta')).get('meta') };
    offlineStatus(); home();
    navigator.storage?.persist?.();    // ask the phone not to clear this data by itself
  } catch (e) {
    app.innerHTML = '<div class="page"><h1>Bilingual could not open</h1><p class="note">Connect to the internet once and open it again. If you are in Private Browsing, use a normal tab.</p></div>';
    console.error(e);
  }
  watchForUpdates();
  navigator.serviceWorker?.controller ? loadClips() : navigator.serviceWorker?.ready.then(loadClips) ?? loadClips();
})();
