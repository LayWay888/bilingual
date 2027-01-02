'use strict';
/* Listening: listen-first sentences, recordings with questions, and exam practice. Loaded before app.js. */
const LISTEN_NEW = 10, AUDIO_CACHE = 'bilingual-audio-1', EXAM_SIZE = 8;
let recordings = null, sentenceInfo = null, openListen;      // listen.json and the sentence index
let listenOrder = [], listenLevels = {};
const tabs = () => `<nav class="tabs" aria-label="Sections">${[['cards', 'Flashcards'], ['listen', 'Listening'], ['progress', 'Progress']].map(([k, n]) =>
  `<button data-tab="${k}" ${tab === k ? 'aria-current="page"' : ''}>${n}</button>`).join('')}</nav>`;

/* ---------- listen-first sentences ---------- */
// Each HSK 1 to 4 sentence in the app also becomes a card you hear before you see. It has its own progress.
function planListening() {
  listenOrder = []; listenLevels = {};
  const levelOf = new Map(); levels.forEach(l => l.decks.forEach(d => d.cards.forEach(c => levelOf.set(c.id, l.id))));
  for (const c of examCards) {
    const [zh, py, en] = c.t === 'phrase' ? [c.zh, c.py, c.en] : c.ex || []; if (!zh) continue;
    const x = { id: 'L-' + c.id, t: 'listen', zh, py, en }, l = levelOf.get(c.id);
    byId.set(x.id, x); listenOrder.push(x); (listenLevels[l] ||= []).push(x);
  }
  [listenOrder, ...Object.values(listenLevels)].forEach(a => { a.listen = true; });
}
// The main mix only uses sentences whose characters you have already learned to read.
const canRead = c => [...c.zh].every(x => { const k = byId.get('c-' + x); return !k || isKnown(k); });
const moreToHear = cards => cards.some(c => !progress.has(c.id) && unlocked(c, cards === listenOrder));

/* ---------- audio files ---------- */
const bigFiles = () => [...new Set([...Object.values(sentenceInfo?.packs || {}), ...(recordings?.levels || []).flatMap(l => [l.pack, ...l.tasks.flatMap(t => t.pack || [])])])];
const mb = files => Math.round(files.reduce((n, f) => n + ((sentenceInfo?.sizes[f] || recordings?.sizes[f]) || 0), 0) / 1e6);
const cached = async f => { try { return await (await caches.open(AUDIO_CACHE)).match('audio/' + f); } catch (e) { return null; } };
const asked = {};
// Gets a pack from this phone, or from the internet and then keeps it here.
function getPack(f) {
  return asked[f] ||= (async () => {
    let r = await cached(f);
    if (!r) {
      r = await fetch('audio/' + f); if (!r.ok) throw 0;
      try { await (await caches.open(AUDIO_CACHE)).put('audio/' + f, r.clone()); } catch (e) { /* still plays, just not saved */ }
    }
    return packs[f] = await r.blob();
  })().catch(e => { delete asked[f]; throw e; });
}
let saved = new Set(), saving1 = '';
async function countSaved() { const have = new Set(); for (const f of bigFiles()) if (await cached(f)) have.add(f); saved = have; }
async function loadSentences() {
  try {
    [recordings, sentenceInfo] = await Promise.all(['listen.json', 'sentences.json'].map(f => fetch(f).then(r => r.json())));
    for (const [id, [pack, at, len]] of Object.entries(sentenceInfo.clips)) clipIndex['s-' + id] = [at, len, pack];
    await countSaved();
    for (const f of Object.values(sentenceInfo.packs)) if (saved.has(f)) await getPack(f);
  } catch (e) { /* listening needs these files; the flashcards do not */ }
  if (view === 'home' && tab === 'listen') home();
}
async function saveAll() {
  if (saving1) return;
  const files = bigFiles().filter(f => !saved.has(f));
  for (const [n, f] of files.entries()) {
    saving1 = `Saving ${n + 1} of ${files.length}. Keep the app open.`; showSaving();
    try { await getPack(f); if (await cached(f)) saved.add(f); else throw 0; }
    catch (e) { saving1 = ''; toast('The download stopped. Tap again to carry on.'); if (view === 'home' && tab === 'listen') home(); return; }
  }
  saving1 = ''; toast('All listening audio is saved on this phone'); if (view === 'home' && tab === 'listen') home();
}
const showSaving = () => { const el = $('#saving'); if (el) { el.textContent = saving1; $('[data-act=saveall]')?.remove(); } };

/* ---------- listening home ---------- */
const scoreOf = t => meta.listen?.[t.id];
function listenHome() {
  const head = `<header class="top"><h1>Bilingual</h1><button class="text-btn" data-go="settings">Settings</button></header>${tabs()}`;
  if (!recordings) { app.innerHTML = `<div class="page">${head}<p class="note">Loading the recordings. If this stays here, connect to the internet and open the app again.</p></div>`; return; }
  openListen ??= (recordings.levels.find(l => l.tasks.some(t => !scoreOf(t))) || recordings.levels[0]).id;
  const p = pile(listenOrder), due = p.review.length + p.learning.length, files = bigFiles(), left = files.filter(f => !saved.has(f));
  const parts = []; if (due) parts.push(`${due} to review`); if (p.fresh.length) parts.push(`${p.fresh.length} new`);
  app.innerHTML = `<div class="page">${head}
    <section class="today">
      <p class="count">Listen first</p>
      <p class="detail">${p.total ? `Hear a sentence, work out what it means, then flip. ${parts.join(', ')}.` : 'Sentences appear here once you have learned their characters in Flashcards. You can also open a level below.'}</p>
      <button class="primary" data-study="listen" ${p.total ? '' : 'disabled'}>${p.total ? 'Listen' : 'Nothing ready yet'}</button>
    </section>
    ${left.length ? `<p class="note first" id="saving">${saving1 || `To listen with no internet, save the audio on this phone (${mb(left)} MB).`}</p>${saving1 ? '' : '<button class="outline" data-act="saveall">Save for offline use</button>'}` : ''}
    ${recordings.levels.map(l => {
      const heard = l.tasks.filter(scoreOf).length, open = openListen === l.id;
      return `<section class="level"><button class="level-head" data-l="${l.id}" aria-expanded="${open}"><h2>${esc(l.name)}</h2><span>${heard} of ${l.tasks.length} heard</span></button>
      ${open ? `<div class="pair"><button class="outline" data-exam="${l.id}">Exam practice</button><button class="outline" data-study="listen-${l.id}">Sentences</button></div>
        <div class="decks">${l.tasks.map(t => { const s = scoreOf(t); return `<button class="deck rec" data-rec="${t.id}"><span class="name">${esc(t.title)}<small>${clock(t.secs)}</small></span><span class="due ${s && s.best === t.q.length ? 'full' : ''}">${s ? `${s.best} of ${t.q.length}` : ''}</span></button>`; }).join('')}</div>` : ''}</section>`;
    }).join('')}</div>`;
  scrollTo(0, 0);
}

/* ---------- recordings ---------- */
const track = new Audio(); track.preservesPitch = true;
const SPEEDS = [[1, 'Normal'], [1.15, 'Faster'], [0.85, 'Slower']];
let speed = 0, rec = null, trackUrl, stopAt = null;
const clock = x => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
const stopTrack = () => { track.pause(); rec = null; stopAt = null; };
const findTask = id => { for (const l of recordings.levels) { const t = l.tasks.find(t => t.id === id); if (t) return [l, t]; } return []; };
const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/></svg>';

// exam: { level, queue, results, n } when this recording is part of exam practice
async function openRec(id, { exam = null, picks = null } = {}) {
  const [l, t] = findTask(id); if (!t) return;
  track.pause(); player.pause(); stopAt = null; view = 'listen';
  const r = rec = { l, t, exam, picks: picks || t.q.map(() => null), done: !!picks, ready: false, over: false, want: false };
  drawRec(); scrollTo(0, 0);
  try {
    const pack = await getPack(t.pack || l.pack); if (rec !== r) return;
    URL.revokeObjectURL(trackUrl); trackUrl = URL.createObjectURL(pack.slice(t.at[0], t.at[0] + t.at[1], 'audio/mpeg'));
    track.src = trackUrl; track.defaultPlaybackRate = track.playbackRate = exam ? 1 : SPEEDS[speed][0];
    r.ready = true; if (r.want) go(); recTick();
  } catch (e) { if (rec === r) toast('This recording is not on the phone yet. Connect to the internet and try again.'); }
}
const go = () => track.play().catch(() => toast('Tap play to start'));
function drawRec() {
  const { l, t, exam, picks, done, over } = rec, zh = l.questions === 'zh', right = t.q.filter((q, i) => picks[i] === q.c).length;
  const lang = zh ? 'lang="zh-Hans"' : '', live = exam && !done;
  app.innerHTML = `<div class="page listen"><div class="bar"><button class="text-btn" data-act="closerec">${exam && done ? 'Back to results' : 'Close'}</button><span class="left">${live ? `${exam.n + 1} of ${exam.queue.length}` : esc(l.name)}</span></div>
    <h1>${live ? 'Exam practice' : esc(t.title)}</h1>
    <section class="player"><button class="play" data-act="play" aria-label="${live ? 'Play once' : 'Play or pause'}" ${live && over ? 'disabled' : ''}>${PLAY}</button>
      <div class="track time"><i></i></div>
      <div class="times2"><span id="now">0:00</span>${live ? `<span>Plays once</span>` : `<button data-act="back5" aria-label="Back five seconds">Back 5 s</button><button data-act="speed">${SPEEDS[speed][1]}</button>`}<span>${clock(t.secs)}</span></div></section>
    ${done ? `<p class="score">${right} of ${t.q.length} correct</p>` : ''}
    ${t.q.map((q, i) => `<section class="q"><h3 ${lang}>${esc(q.q)}</h3>${q.o.map((o, j) => `<button class="option ${done ? (j === q.c ? 'ok' : j === picks[i] ? 'no' : '') : j === picks[i] ? 'on' : ''}" ${lang} data-act="pick" data-q="${i}" data-o="${j}" aria-pressed="${j === picks[i]}" ${done ? 'disabled' : ''}>${esc(o)}</button>`).join('')}
      ${done ? `<div class="why">${q.en ? `<p>${esc(q.en)}</p>` : ''}<button data-act="line" data-n="${q.l}">Hear the part with the answer</button></div>` : ''}</section>`).join('')}
    ${done ? `<h2>Transcript</h2><p class="soft">Tap a line to hear it again.</p>${t.lines.map((x, i) => `<button class="line" data-act="line" data-n="${i}"><span class="zh" lang="zh-Hans">${x.zh}</span><span>${esc(x.py)}</span><span class="soft">${esc(x.en)}</span></button>`).join('')}
      ${exam ? '' : `<button class="primary" data-act="nextrec">Next recording</button><div class="center"><button class="text-btn" data-act="again">Try this one again</button></div>`}`
    : `<button class="primary" data-act="check" ${canCheck() ? '' : 'disabled'}>${live ? (exam.n + 1 < exam.queue.length ? 'Next' : 'Finish') : 'Check answers'}</button>`}</div>`;
  recTick();
}
const canCheck = () => rec.exam ? rec.over : !rec.picks.includes(null);
function recTick() {
  if (!rec || view !== 'listen') return;
  const c = track.currentTime || 0, bar = $('.player .track i'); if (!bar) return;
  bar.style.transform = `scaleX(${rec.ready ? Math.min(1, c / rec.t.secs) : 0})`; $('#now').textContent = clock(c);
  const b = $('.play'), on = !track.paused; if (b.dataset.on !== String(on)) { b.dataset.on = on; b.innerHTML = on ? PAUSE : PLAY; }
  if (stopAt !== null && c >= stopAt) { stopAt = null; track.pause(); }
  document.querySelectorAll('.line').forEach((x, i) => x.classList.toggle('now', on && c >= rec.t.lines[i].at[0] && c < rec.t.lines[i].at[1] + 0.25));
}
['play', 'pause', 'timeupdate', 'seeked'].forEach(e => track.addEventListener(e, recTick));
track.addEventListener('ended', () => { if (rec?.exam && !rec.done) { rec.over = true; $('.play').disabled = true; $('.primary').disabled = false; } recTick(); });
function check() {
  const { t, picks, exam } = rec; if (!canCheck()) return;
  const right = t.q.filter((q, i) => picks[i] === q.c).length, old = meta.listen?.[t.id];
  meta.listen = { ...meta.listen, [t.id]: { n: (old?.n || 0) + 1, best: Math.max(right, old?.best || 0), last: right, at: Date.now() } };
  if (!meta.firstUse) meta.firstUse = Date.now();
  saveMeta(); track.pause();
  if (!exam) { rec.done = true; drawRec(); $('.score').scrollIntoView({ block: 'start' }); return; }
  exam.results.push({ id: t.id, picks, right });
  if (++exam.n < exam.queue.length) { openRec(exam.queue[exam.n], { exam }); rec.want = true; if (rec.ready) go(); } else examResult(exam);
}

/* ---------- exam practice ---------- */
function startExam(levelId) {
  const l = recordings.levels.find(l => l.id === levelId);
  // Recordings you have not heard come first, then the ones you heard longest ago.
  const queue = l.tasks.map(t => [scoreOf(t)?.at || 0, Math.random(), t.id]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, EXAM_SIZE).map(x => x[2]);
  const exam = { l, queue, results: [], n: 0 }, n = queue.reduce((s, id) => s + findTask(id)[1].q.length, 0);
  track.pause(); rec = { exam }; view = 'listen';
  app.innerHTML = `<div class="page listen"><div class="bar"><button class="text-btn" data-act="closerec">Close</button><span class="left">${esc(l.name)}</span></div><h1>Exam practice</h1>
    <p class="lead">${queue.length} recordings and ${n} questions. Each recording plays once, at normal speed, and you cannot pause it. Read the questions while you listen.</p><button class="primary" data-act="beginexam">Start</button></div>`;
  scrollTo(0, 0); new Set(queue.map(id => findTask(id)[1].pack || l.pack)).forEach(f => getPack(f).catch(() => {}));
}
function examResult(exam) {
  track.pause(); view = 'listen'; rec = { exam, results: true };
  const total = exam.queue.reduce((s, id) => s + findTask(id)[1].q.length, 0), right = exam.results.reduce((s, r) => s + r.right, 0);
  app.innerHTML = `<div class="page listen"><div class="bar"><span></span><span class="left">${esc(exam.l.name)}</span></div><h1>${right} of ${total} correct</h1>
    <p class="lead">${Math.round(100 * right / total)}%. Open a recording to see what you missed and read the transcript.</p>
    <div class="decks">${exam.results.map((r, i) => { const t = findTask(r.id)[1]; return `<button class="deck rec" data-act="review" data-n="${i}"><span class="name">${esc(t.title)}<small>${clock(t.secs)}</small></span><span class="due ${r.right === t.q.length ? 'full' : ''}">${r.right} of ${t.q.length}</span></button>`; }).join('')}</div>
    <button class="primary" data-go="home">Done</button></div>`;
  scrollTo(0, 0);
}

/* ---------- taps ---------- */
function listenTap(d, b) {
  if (d.tab) { tab = d.tab; home(); return true; }
  if (d.l) { openListen = openListen === d.l ? null : d.l; const y = scrollY; home(); scrollTo(0, y); return true; }
  if (d.rec) { openRec(d.rec); return true; }
  if (d.exam) { startExam(d.exam); return true; }
  const act = {
    saveall: saveAll,
    closerec: () => { const e = rec?.exam; if (e && rec.done) examResult(e); else home(); },
    play: () => {
      if (rec.exam && !rec.done) { if (!track.paused || rec.over) return; }
      stopAt = null; if (!rec.ready) { rec.want = !rec.want; if (rec.want) toast('Getting the recording'); return; }
      track.paused ? go() : track.pause();
    },
    back5: () => { stopAt = null; track.currentTime = Math.max(0, track.currentTime - 5); },
    speed: () => { speed = (speed + 1) % SPEEDS.length; track.defaultPlaybackRate = track.playbackRate = SPEEDS[speed][0]; b.textContent = SPEEDS[speed][1]; },
    pick: () => {
      rec.picks[+d.q] = +d.o;
      b.parentElement.querySelectorAll('.option').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      $('.primary').disabled = !canCheck();
    },
    check, again: () => openRec(rec.t.id),
    nextrec: () => { const ts = rec.l.tasks, i = ts.indexOf(rec.t), after = [...ts.slice(i + 1), ...ts.slice(0, i)]; openRec((after.find(t => !scoreOf(t)) || after[0]).id); },
    line: () => { if (!rec.ready) return; const x = rec.t.lines[+d.n].at; track.currentTime = Math.max(0, x[0] - 0.05); stopAt = x[1] + 0.1; go(); },
    beginexam: () => { const e = rec.exam; openRec(e.queue[0], { exam: e }); rec.want = true; if (rec.ready) go(); },
    review: () => { const r = rec.exam.results[+d.n]; openRec(r.id, { exam: rec.exam, picks: r.picks }); },
  }[d.act];
  if (!act) return false;
  act(); return true;
}
