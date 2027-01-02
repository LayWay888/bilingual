'use strict';
/* Bilingual: HSK flashcards. Everything runs and is saved on this device. */
const { createEmptyCard, Rating, State } = window.FSRS;
const LEVEL_FILES = ['hsk1', 'hsk2', 'hsk3', 'hsk4', 'hsk5', 'hsk6', 'hsk7', 'niche'].map(n => `cards/${n}.json`);
const DAY = 864e5;
const NEW_DAY_HOUR = 4;               // a study day starts at 4 am, not midnight
// The exam covers HSK 1 to 4. gaps.js decides when each card comes back.
const EXAM = ['hsk1', 'hsk2', 'hsk3', 'hsk4'], EXAM_OVER = new Date(2027, 11, 12);
const GAP_RULES = 2;                  // raised when the rules change, so saved dates are brought into line once
const MIN = 6e4, TIMES = [15, 30, 45], DAY_LIMIT = 45 * MIN;   // timed practice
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
let meta = { newPerDay: 10, day: '', newToday: 0, doneToday: 0, timedToday: 0, flags: {}, lastBackup: 0, firstUse: 0 };
const dayStart = (d = new Date()) => { const x = new Date(d); if (x.getHours() < NEW_DAY_HOUR) x.setDate(x.getDate() - 1); x.setHours(NEW_DAY_HOUR, 0, 0, 0); return x; };
const dayEnd = () => { const x = dayStart(); x.setDate(x.getDate() + 1); return x; };
const dayKey = () => { const d = dayStart(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
function rollDay() { if (meta.day !== dayKey()) { meta.day = dayKey(); meta.newToday = 0; meta.doneToday = 0; meta.timedToday = 0; } }

/* ---------- choosing cards ---------- */
const isKnown = c => progress.get(c.id)?.state === State.Review;
let studyOrder = [], examCards = [];
// Main study goes level by level, taking one card from each topic in turn, because look-alike
// topics learned in one block are easier to mix up. Niche words use only HSK 1 to 4 characters,
// so they come after HSK 4.
function planOrder() {
  const rank = id => id === 'niche' ? 4.5 : +id.slice(3);
  studyOrder = [...levels].sort((a, b) => rank(a.id) - rank(b.id)).flatMap(l =>
    l.decks.flatMap((d, n) => d.cards.map((c, i) => ({ c, i, n }))).sort((a, b) => a.i - b.i || a.n - b.n).map(x => x.c));
  levels.forEach(l => l.decks.forEach(d => d.cards.forEach(c => { c.exam = EXAM.includes(l.id); byId.set(c.id, c); })));
  examCards = studyOrder.filter(c => c.exam);
}
const examAhead = () => Date.now() < EXAM_OVER;
const stage = c => !examAhead() || !(c.exam || c.t === 'listen') ? 'other' : c.exam && examCards.every(x => progress.has(x.id)) ? 'hold' : 'exam';
async function alignGaps() {
  if (meta.gapRules === GAP_RULES) return;
  const m = { ...meta, gapRules: GAP_RULES }, last = new Map();
  for (const l of (await readAll('log')).values()) last.set(l.id, l.rating);
  const moved = window.Gaps.bringForward(progress, last, id => { const c = byId.get(id); return c ? stage(c) : 'other'; }, new Date());
  await write(st => { moved.forEach(([id, p]) => st('cards').put(p, id)); st('meta').put(m, 'meta'); });
  moved.forEach(([id, p]) => progress.set(id, p)); meta = m;
}
// A sentence is introduced on a later day than its character, so the two are spaced apart.
function unlocked(c, main) {
  if (c.t === 'listen') return !main || canRead(c);
  if (c.t === 'phrase') { const p = progress.get(c.of); return p?.state === State.Review && +p.last_review < +dayStart(); }
  // In main study an HSK word waits until you know its characters. Opening its deck shows it straight away.
  if (main && c.ex) return [...c.zh].every(x => { const k = byId.get('c-' + x); return !k || isKnown(k); });
  return true;
}
function pile(cards, timed) {
  rollDay();
  const now = Date.now(), end = dayEnd().getTime(), main = cards === studyOrder || cards === listenOrder, learning = [], review = [], fresh = [];
  for (const c of cards) {
    const p = progress.get(c.id);
    if (!p) { if (unlocked(c, main)) fresh.push(c); }
    else if (p.state === State.Learning || p.state === State.Relearning) { if (+p.due < end) learning.push(c); }
    else if (+p.due < end) review.push(c);
  }
  const by = (a, b) => progress.get(a.id).due - progress.get(b.id).due;
  learning.sort(by);
  const first = examAhead() ? c => c.exam ? 0 : 1 : () => 0;      // if time is short, exam cards are reviewed first
  review.sort((a, b) => first(a) - first(b) || by(a, b));
  // Listening has no daily limit: each session brings up to 10 new sentences, and you can start another.
  const room = timed ? Infinity : cards.listen ? LISTEN_NEW - (session?.listen ? session.fresh : 0) : Math.max(0, meta.newPerDay - meta.newToday);
  return { now, learning, review, fresh: fresh.slice(0, room), total: learning.length + review.length + Math.min(room, fresh.length) };
}
function nextCard(cards, lastId, timed) {
  const p = pile(cards, timed);
  const ready = p.learning.filter(c => +progress.get(c.id).due <= p.now);
  if (ready.length) return ready[0];
  // Exam cards: one new card for every four, even when reviews are waiting. Higher levels and
  // niche words: reviews first, so new cards never pile up on top of overdue ones.
  const mix = cards.listen ? session.done % 4 === 3 : p.fresh[0]?.exam && meta.doneToday % 4 === 3;
  if (p.fresh.length && (!p.review.length || mix)) return p.fresh[0];
  if (p.review.length) return p.review[0];
  // Nothing else left: bring a card you are still learning forward rather than make you wait.
  return p.learning.find(c => c.id !== lastId) || p.learning[0] || null;
}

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
// Recordings come in packs, so adding more never means downloading the earlier ones again.
// An index entry is [start, length, pack]: 0 to 3 are words, a name is a pack of sentences.
// Packs 2 and 3 are for HSK 5 and above. They download the first time one of their recordings is wanted.
const packs = {}; let clipIndex = {}, clipUrl;
const player = new Audio(); player.preservesPitch = true;
const getFile = (f, as) => fetch('audio/' + f).then(r => { if (!r.ok) throw 0; return r[as](); });
const WORD_PACKS = ['clips', 'more', 'higher', 'highest'];
const LATER = [{ n: 2, name: 'HSK 5 and 6', mb: 23 }, { n: 3, name: 'HSK 7–9', mb: 27 }];
async function loadClips() {
  const lists = await Promise.all(WORD_PACKS.map(async (f, n) => {
    try {
      const i = await getFile(f + '.json', 'json');
      if (n < 2) packs[n] = await getFile(f + '.bin', 'blob');
      else if (await cached(f + '.bin')) packs[n] = await getPack(f + '.bin');
      return i;
    } catch (e) { return {}; /* the phone's own voice is used instead */ }
  }));
  // In this order, because a later list can correct an earlier one. null means the phone's voice is better.
  clipIndex = Object.assign({}, ...lists, clipIndex);
}
const fetching = {};
async function getLater(n) {
  if (packs[n] || fetching[n] || !navigator.onLine) return;
  const p = LATER.find(x => x.n === n); fetching[n] = true;
  toast(`Saving the ${p.name} recordings (${p.mb} MB)`);
  try { packs[n] = await getPack(WORD_PACKS[n] + '.bin'); toast(`${p.name} recordings saved`); }
  catch (e) { toast('Could not save the recordings. Try again later.'); }
  delete fetching[n]; if (view === 'settings') settings(true);
}
function playClip(key, rate = 1) {
  const at = clipIndex[key], pack = at && packs[at[2] || 0];
  if (!pack) { if (at?.[2] > 1) getLater(at[2]); return false; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  URL.revokeObjectURL(clipUrl); clipUrl = URL.createObjectURL(pack.slice(at[0], at[0] + at[1], 'audio/mpeg'));
  player.src = clipUrl; player.defaultPlaybackRate = player.playbackRate = rate; player.play().catch(() => toast('Tap again to hear it'));
  return true;
}
function speak(text, rate = 1) {     // the phone's own Chinese voice
  if (!('speechSynthesis' in window)) return toast('This browser has no Chinese voice');
  player.pause();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'zh-CN'; u.rate = 0.85 * rate;
  const v = speechSynthesis.getVoices().find(v => /^zh[-_](CN|Hans)/i.test(v.lang)); if (v) u.voice = v;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}
function say(c, what, rate) {
  if (c.t === 'listen') return playClip('s-' + c.id.slice(2), rate) || speak(c.zh, rate);
  const k = c.id.slice(2);
  if (what === 'example') return playClip('s-' + c.id) || speak(c.ex[0]);
  if (c.t === 'word') return playClip('n-' + k) || speak(c.zh);
  if (c.t !== 'char') return playClip('s-' + c.id) || speak(c.zh);
  if (what === 'word') return playClip('w-' + k) || speak(c.w[0]);
  // Characters with no tone of their own, such as 么, are heard inside their word.
  return playClip('c-' + k) || playClip('w-' + k) || speak(c.w[0]);
}
const SPEAKER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/></svg>';
const GRID = '<svg viewBox="0 0 100 100" aria-hidden="true"><line x1="50" y1="0" x2="50" y2="100"/><line x1="0" y1="50" x2="100" y2="50"/></svg>';

/* ---------- home ---------- */
let view = 'home', tab = 'cards', openLevel, offlineNote = '';
// Timed choices for today. Never more than 45 minutes a day in total.
function timeLeft() { rollDay(); return Math.max(0, DAY_LIMIT - (meta.timedToday || 0)); }
function timeChoices() {
  const left = Math.floor(timeLeft() / MIN + 1e-6), list = TIMES.filter(m => m <= left);
  if (left >= 1 && !list.includes(left)) list.push(left);
  return list;
}
function home() {
  bank(); keepTime(); stopTrack(); view = 'home'; session = null;
  if (tab === 'progress') return progressHome();
  if (tab === 'listen') return listenHome();
  if (openLevel === undefined) openLevel = (levels.find(l => l.decks.some(d => d.cards.some(c => !isKnown(c)))) || levels[0]).id;
  const p = pile(studyOrder);
  const parts = [];
  if (p.review.length + p.learning.length) parts.push(`${p.review.length + p.learning.length} to review`);
  if (p.fresh.length) parts.push(`${p.fresh.length} new`);
  const seen = progress.size > 0, times = timeChoices();
  const stale = seen && Date.now() - (meta.lastBackup || meta.firstUse) > 7 * DAY;
  app.innerHTML = `<div class="page">
    <header class="top"><h1>Bilingual</h1><button class="text-btn" data-go="settings">Settings</button></header>
    ${tabs()}
    <section class="today">
      <p class="count">${p.total ? plural(p.total, 'card') + ' for today' : 'All done for today'}</p>
      <p class="detail">${p.total ? parts.join(', ') : `${plural(meta.doneToday, 'review')} finished. New cards arrive tomorrow.`}</p>
      <button class="primary" data-study="all" ${p.total ? '' : 'disabled'}>${p.total ? 'Study' : 'Nothing due'}</button>
      <div class="timed"><h2>Timed practice</h2><p>${times.length ? `A mix of reviews and new cards until time is up. ${plural(Math.floor(timeLeft() / MIN + 1e-6), 'minute')} left today.` : 'You have used your 45 minutes for today.'}</p>
      ${times.length ? `<div class="times">${times.map(m => `<button data-timed="${m}">${m} min</button>`).join('')}</div>` : ''}</div>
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
function study(id, minutes) {
  const cards = id === 'all' ? studyOrder : id === 'listen' ? listenOrder : id.startsWith('listen-') ? listenLevels[id.slice(7)] : levels.flatMap(l => l.decks).find(d => d.id === id).cards;
  view = 'study'; session = { cards, card: null, shown: false, done: 0, undo: null, fresh: 0, reviews: 0, recalled: 0, listen: !!cards.listen, id };
  if (minutes) session.clock = { total: minutes * MIN, used: 0, saved: 0, last: performance.now(), paused: false };
  advance();
}
function advance(lastId) {
  const s = session, t = s.clock;
  s.over = !!t && t.used >= t.total;
  s.card = s.over ? null : nextCard(s.cards, lastId, !!t); s.shown = false; s.options = null; draw(true);
  if (s.listen && s.card) say(s.card);
  else if (s.card) for (const k of 'ncw') { const at = clipIndex[`${k}-${s.card.id.slice(2)}`]; if (at?.[2] > 1) getLater(at[2]); }
}

/* ---------- timed practice ---------- */
const running = () => { const t = session?.clock; return view === 'study' && t && session.card && !t.paused && !document.hidden ? t : null; };
const clockText = t => { const x = Math.ceil(Math.max(0, t.total - t.used) / 1000); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
function tick() {
  const t = session?.clock; if (!t) return;
  const now = performance.now(), gone = now - t.last; t.last = now;
  if (!running()) return;
  t.used = Math.min(t.total, t.used + (gone > 5000 ? 1000 : gone));     // a long gap means the phone was asleep
  const out = $('.clock'); if (!out) return;
  const text = t.used >= t.total ? 'Last card' : clockText(t); if (out.textContent !== text) out.textContent = text;
  $('.track i').style.transform = `scaleX(${t.used / t.total})`;
}
setInterval(tick, 250);
// Adds the time used so far to today's total.
function countTime() { const t = session?.clock; if (!t) return false; tick(); rollDay(); const d = t.used - t.saved; t.saved = t.used; meta.timedToday = Math.min(DAY_LIMIT, (meta.timedToday || 0) + d); return d > 0; }
function keepTime() { if (countTime()) saveMeta(); }
function pause(on) { const t = session?.clock; if (!t || !session.card) return; keepTime(); t.paused = on; t.last = performance.now(); draw(false); }

function summary(s, left) {
  const t = s.clock, mins = t && Math.max(1, Math.round(t.used / MIN));
  const rows = [['New cards', s.fresh], ['Reviews', s.reviews], ...(s.reviews ? [['Remembered', Math.round(100 * s.recalled / s.reviews) + '%']] : [])];
  return `<div class="done"><h2>${s.over ? "Time's up" : "That's everything for now"}</h2>
    <p>${t ? `${plural(mins, 'minute')} of practice.` : `${plural(s.done, 'card')} in this session.`}${s.over && left ? ` ${plural(left, 'card')} still waiting for you, and they come first next time.` : ''}</p>
    ${s.done ? `<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}</div>`;
}
function draw(entering) {
  const s = session, c = s.card, t = s.clock, p = pile(s.cards), left = p.total;
  const part = t ? t.used / t.total : s.done + left ? s.done / (s.done + left) : 1;
  const bar = `<div class="bar"><button class="text-btn" data-go="home">Close</button>
    <div class="track ${t ? 'time' : ''}" role="progressbar" aria-label="${t ? 'Time used' : 'Session progress'}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(part * 100)}"><i style="transform:scaleX(${part})"></i></div>
    ${t ? (c ? `<button class="text-btn clock" data-act="pause" aria-label="Pause the timer">${t.used >= t.total ? 'Last card' : clockText(t)}</button>` : '') : `<span class="left" aria-label="${left} left">${left}</span>`}</div>`;
  if (!c) {
    if (t) keepTime();
    app.innerHTML = `<div class="study">${bar}${summary(s, p.review.length + p.learning.length)}
      <div class="foot">${s.listen && moreToHear(s.cards) ? `<button class="primary" data-study="${s.id}">Listen to more</button>` : `<button class="primary" data-go="home">Back to ${s.listen ? 'listening' : 'decks'}</button>`}<div class="tools"><button class="text-btn" data-act="undo" ${s.undo ? '' : 'hidden'}>Undo</button></div></div></div>`;
    return;
  }
  if (t?.paused) {
    app.innerHTML = `<div class="study">${bar}<div class="done"><h2>Paused</h2><p>${clockText(t)} left</p></div><div class="foot"><button class="primary" data-act="resume">Resume</button><div class="tools"></div></div></div>`;
    $('.clock').disabled = true; return;
  }
  const speaker = (act, label) => `<button class="say" data-act="${act}" aria-label="${label}">${SPEAKER}</button>`;
  const char = c.t === 'char', ear = c.t === 'listen';
  // Short words sit in a row of practice squares; longer sayings are set as a line of text.
  const zh = ear && !s.shown ? `<div class="ear"><button class="play" data-act="say" aria-label="Hear it again">${SPEAKER}</button><p>Work out what it means, then flip.</p><button class="text-btn" data-act="sayslow">Slower</button></div>`
    : char ? `<div class="square">${GRID}<b lang="zh-Hans">${c.zh}</b></div>`
    : c.t === 'word' && c.zh.length <= 4 ? `<div class="squares" lang="zh-Hans" role="img" aria-label="${c.zh}">${[...c.zh].map(x => `<div class="square">${GRID}<b>${x}</b></div>`).join('')}</div>`
    : `<p class="sentence" lang="zh-Hans">${c.zh}</p>`;
  const back = !s.shown ? '' : `<div class="answer">
      <div class="pinyin"><span>${esc(c.py)}</span>${speaker('say', 'Hear it')}</div>
      <p class="meaning">${esc(c.en)}</p>
      ${c.note ? `<p class="usage">${esc(c.note)}</p>` : ''}
      ${c.ex ? `<div class="word example"><p class="zh" lang="zh-Hans">${c.ex[0]}</p><div class="pinyin"><span>${esc(c.ex[1])}</span>${speaker('sayexample', 'Hear the example sentence')}</div><p>${esc(c.ex[2])}</p></div>` : ''}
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
      s.options = window.Gaps.options(progress.get(s.card.id) || createEmptyCard(now), now, stage(s.card)); s.options.now = now;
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
  rollDay(); countTime();
  if (!s.listen) { if (!before) meta.newToday++; meta.doneToday++; }
  if (!meta.firstUse) meta.firstUse = Date.now();
  try {
    const key = await write((st, out) => {
      st('cards').put(next.card, id); st('meta').put(meta, 'meta');
      st('log').add({ id, rating: r, at: s.options.now, state: next.log.state }).onsuccess = e => out(e.target.result);
    });
    progress.set(id, next.card);
    s.undo = { id, before, meta: metaBefore, key, tally: [s.fresh, s.reviews, s.recalled] }; s.done++;
    if (!before) s.fresh++; else if (before.state === State.Review) { s.reviews++; if (r !== Rating.Again) s.recalled++; }
    advance(id);
  } catch (e) { meta = metaBefore; toast('Could not save that rating. Try again.'); }
  saving = false;
}
async function undo() {
  const s = session, u = s?.undo; if (!u || saving) return;
  saving = true;
  countTime();
  const keep = { flags: meta.flags, timedToday: meta.timedToday };
  try {
    await write(st => {
      u.before ? st('cards').put(u.before, u.id) : st('cards').delete(u.id);
      st('log').delete(u.key); st('meta').put({ ...u.meta, ...keep }, 'meta');
    });
    meta = { ...u.meta, ...keep }; [s.fresh, s.reviews, s.recalled] = u.tally;
    u.before ? progress.set(u.id, u.before) : progress.delete(u.id);
    s.undo = null; s.done--; s.card = byId.get(u.id); s.shown = false; s.options = null; draw(true);
  } catch (e) { toast('Could not undo. Try again.'); }
  saving = false;
}
const saveMeta = () => write(st => st('meta').put(meta, 'meta')).catch(() => toast('Could not save that change'));

/* ---------- settings and backup ---------- */
const PACES = [0, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200];
// Simulated with this app's own scheduler: each unfamiliar card a day means about 6 cards a day
// by the second week and 15 after two months. Each one you already know and rate Easy means up to 6.
function paceNote() {
  const n = meta.newPerDay, f = x => x.toLocaleString('en-AU');
  if (!n) return 'No new cards. You will only see cards that are due for review.';
  const load = `If these are new to you, expect about ${f(n * 6)} cards a day by the second week and ${f(n * 15)} after two months.`;
  if (n <= 20) return load;
  return `${load} This pace suits cards you already know and can rate Easy, which need up to ${f(n * 6)}. For unfamiliar characters, 10 to 20 a day is easier to keep up.`;
}
function settings(stay) {
  bank(); keepTime(); stopTrack(); view = 'settings'; session = null;
  const flags = Object.keys(meta.flags).map(id => byId.get(id)).filter(Boolean);
  const last = meta.lastBackup ? new Date(meta.lastBackup).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never';
  app.innerHTML = `<div class="page">
    <header class="top"><h1>Settings</h1><button class="text-btn" data-go="home">Done</button></header>
    <section class="group"><h2>Study</h2>
      <div class="row"><span id="npd">New cards a day</span><span class="step" role="group" aria-labelledby="npd"><button data-step="down" aria-label="Fewer">−</button><output>${meta.newPerDay}</output><button data-step="up" aria-label="More">+</button></span></div>
      <p id="pace" aria-live="polite">${paceNote()}</p>
      <p>Timed practice ignores this number. It adds new cards for as long as you have time.</p></section>
    <section class="group"><h2>How to rate</h2>
      <div class="row"><b>Unknown</b><span class="val">You did not remember it</span></div>
      <div class="row"><b>Hard</b><span class="val">You half forgot it, or struggled</span></div>
      <div class="row"><b>Good</b><span class="val">You remembered it</span></div>
      <div class="row"><b>Easy</b><span class="val">You knew it at once</span></div>
      <p>Hard brings a card back the next day, however well you knew it before. Its gaps then build up again. Use Unknown when the answer feels new, and you will see it again in 10 minutes.</p></section>
    <section class="group"><h2>Backup</h2>
      <button class="row" data-act="backup"><span class="link">Back up progress</span><span class="val">Last: ${last}</span></button>
      <button class="row" data-act="restore"><span class="link">Restore from a backup</span></button>
      <p>Your progress lives only on this phone. Deleting the app, or clearing Safari's website data, can erase it. A backup saved to Files brings it back.</p></section>
    <section class="group"><h2>Recordings</h2>
      ${LATER.map(p => `<button class="row" data-act="later${p.n}" ${packs[p.n] || fetching[p.n] ? 'disabled' : ''}><span class="${packs[p.n] ? '' : 'link'}">${p.name} words</span><span class="val">${packs[p.n] ? 'Saved' : fetching[p.n] ? 'Saving' : `Save (${p.mb} MB)`}</span></button>`).join('')}
      <p>HSK 1 to 4 words are already saved. Higher levels save themselves the first time you study them, or you can save them here on Wi-Fi.</p></section>
    <section class="group"><h2>Reported cards</h2>
      ${flags.length ? flags.map(c => `<div class="row flagged"><span lang="zh-Hans">${c.zh}</span><button class="text-btn" data-unflag="${c.id}">Remove</button></div>`).join('') + '<button class="row" data-act="copyflags"><span class="link">Copy the list</span></button>' : '<p>None yet. Tap "Report a mistake" on any card that looks wrong.</p>'}</section>
    <section class="group"><h2>Sources</h2><p>Characters, words and levels follow the official HSK 3.0 syllabus. Niche words are extras from outside it. Scheduling uses the open-source FSRS method (ts-fsrs, MIT licence). Meanings and sentences were written for this app.</p><p>Character and word recordings: <a href="https://github.com/hugolpz/audio-cmn">Audio-CMN</a> by Chen Wang, Yue Tan, Nicolas Vion and Hugo Lopez, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Words with no recording, and HSK 5 to 9 and niche sentences, use this phone's own Chinese voice.</p><p>HSK 1 to 4 sentences and all listening recordings are computer voices made with <a href="https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh">Kokoro</a> (Apache 2.0). Each one was checked by two speech recognisers.</p></section>
    <input type="file" accept=".json,application/json" hidden id="file"></div>`;
  $('#file').onchange = e => { const f = e.target.files[0]; if (f) restore(f); };
  if (!stay) scrollTo(0, 0);
}
async function backup() {
  bank();
  const log = [...(await readAll('log')).values()];
  const data = { app: 'bilingual', version: 1, savedAt: new Date(), meta, days, cards: Object.fromEntries(progress), log };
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
  const m = { ...meta, gapRules: 0, ...d.meta };
  try {
    await write(st => {
      ['cards', 'log'].forEach(x => st(x).clear());
      cards.forEach(([k, c]) => st('cards').put(c, k));
      (d.log || []).forEach(l => st('log').add({ ...l, at: new Date(l.at) })); st('meta').put(m, 'meta');
    });
    progress = new Map(cards); meta = m; mergeDays(d.days); await alignGaps().catch(() => {}); toast(`Restored ${plural(n, 'card')}`); home();
  } catch (e) { toast('The restore did not finish. Nothing was changed.'); }
}

/* ---------- taps and keys ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-go],[data-study],[data-timed],[data-tab],[data-rec],[data-exam],[data-l],[data-day],[data-level],[data-act],[data-rate],[data-step],[data-unflag]'); if (!b) return;
  const d = b.dataset;
  if (progressTap(d) || listenTap(d, b)) return;
  if (d.go) return d.go === 'home' ? home() : settings();
  if (d.study) return study(d.study);
  if (d.timed) return study('all', Math.min(+d.timed, timeLeft() / MIN));
  if (d.level) { openLevel = openLevel === d.level ? null : d.level; const y = scrollY; home(); scrollTo(0, y); return; }
  if (d.rate) return rate(+d.rate);
  if (d.step) {
    const n = meta.newPerDay;
    meta.newPerDay = d.step === 'up' ? PACES.find(p => p > n) ?? n : PACES.findLast(p => p < n) ?? n;
    saveMeta(); $('output').textContent = meta.newPerDay; $('#pace').textContent = paceNote(); return;
  }
  if (d.unflag) { delete meta.flags[d.unflag]; saveMeta(); return settings(); }
  const act = {
    flip, undo, backup, say: () => say(session.card), sayword: () => say(session.card, 'word'), sayexample: () => say(session.card, 'example'), sayslow: () => say(session.card, '', 0.75), pause: () => pause(true), resume: () => pause(false), restore: () => $('#file').click(),
    flag: () => { const id = session.card.id; meta.flags[id] ? delete meta.flags[id] : meta.flags[id] = Date.now(); saveMeta(); draw(false); },
    later2: () => { getLater(2); settings(true); }, later3: () => { getLater(3); settings(true); },
    copyflags: () => navigator.clipboard.writeText(Object.keys(meta.flags).map(id => byId.get(id)).filter(Boolean).map(c => `${c.zh} | ${c.py} | ${c.en}`).join('\n')).then(() => toast('Copied'), () => toast('Could not copy'))
  }[d.act]; act && act();
});
document.addEventListener('keydown', e => {
  if (view !== 'study' || e.metaKey || e.ctrlKey || session.clock?.paused) return;
  if (session.shown && e.key >= '1' && e.key <= '4') rate(+e.key);
  else if ((e.key === ' ' || e.key === 'Enter') && e.target === document.body) { e.preventDefault(); flip(); }
});
// Coming back the next day should show that day's cards.
document.addEventListener('visibilitychange', () => {
  if (!db) return;
  const t = session?.clock;
  if (document.hidden) { if (t && view === 'study') { t.used = Math.min(t.total, t.used + (t.paused || !session.card ? 0 : Math.min(1000, performance.now() - t.last))); t.last = performance.now(); keepTime(); } }
  else if (t) t.last = performance.now();
  else if (view === 'home') home();
});
addEventListener('pagehide', () => { if (db) keepTime(); });

/* ---------- start ---------- */
function offlineStatus() {
  const set = t => { offlineNote = t; const el = $('#offline'); if (el) el.textContent = t; };
  if (!('serviceWorker' in navigator)) return set('This browser cannot save the app for offline use.');
  if (!navigator.serviceWorker.controller) set('Saving the app for offline use (about 23 MB). Keep this open for a moment.');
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
    planOrder(); planListening();
    progress = await readAll('cards');
    meta = { ...meta, ...(await readAll('meta')).get('meta') };
    await loadDays(); await alignGaps().catch(e => console.error(e));
    offlineStatus(); home();
    navigator.storage?.persist?.();    // ask the phone not to clear this data by itself
  } catch (e) {
    app.innerHTML = '<div class="page"><h1>Bilingual could not open</h1><p class="note">Connect to the internet once and open it again. If you are in Private Browsing, use a normal tab.</p></div>';
    console.error(e);
  }
  watchForUpdates();
  const sounds = () => Promise.all([loadClips(), loadSentences().then(estimatePast)]);
  navigator.serviceWorker?.controller ? sounds() : navigator.serviceWorker?.ready.then(sounds) ?? sounds();
})();
