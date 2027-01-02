'use strict';
/* Progress: study time, streak and calendar. Everything stays on this phone. Loaded before app.js. */
const GOAL = 15 * 6e4, GOAL_SLACK = 3000;    // a timed 15-minute session must always count, whatever the rounding
const IDLE = 9e4;                            // after 90 seconds with no touch, the time no longer counts
// days: { since, byDay: { '2027-01-02': { c: ms of flashcards, l: ms of listening, est: true if worked out from old reviews } } }
let days = { since: 0, byDay: {} }, daysChanged = false, daysReady = false;
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const studyDay = (d = new Date()) => isoDay(dayStart(d));          // a study day starts at 4 am, like the rest of the app
const spent = k => { const d = days.byDay[k]; return d ? (d.c || 0) + (d.l || 0) : 0; };
const metGoal = k => spent(k) >= GOAL - GOAL_SLACK;
const shift = (k, n) => { const [y, m, d] = k.split('-').map(Number); return isoDay(new Date(y, m - 1, d + n, 12)); };
const wholeMin = ms => Math.floor((ms + GOAL_SLACK) / 6e4);
function spell(ms) {                          // 1 h 5 min, 12 min, under a minute
  const m = wholeMin(ms), h = Math.floor(m / 60);
  return !ms ? '0 min' : m < 1 ? 'Under a minute' : h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

/* ---------- measuring ---------- */
let lastTouch = 0, lastBeat = 0, lastTrack = 0, lastSaved = 0;
['pointerdown', 'scroll', 'keydown', 'touchmove'].forEach(e => addEventListener(e, () => { lastTouch = performance.now(); }, { passive: true, capture: true }));
// What you are doing right now: 'c' flashcards, 'l' listening, or nothing.
function activity() {
  if (view === 'study' && session?.card && !session.clock?.paused) return session.listen ? 'l' : 'c';
  return view === 'listen' && rec?.t ? 'l' : null;
}
function addTime(kind, ms) {
  const k = studyDay(), d = days.byDay[k] ||= { c: 0, l: 0 }, before = metGoal(k);
  d[kind] = (d[kind] || 0) + ms; daysChanged = true;
  if (!before && metGoal(k)) toast(`15 minutes done. Streak: ${plural(streak().now, 'day')}`);
}
function beat() {
  const now = performance.now(), gone = now - lastBeat, at = track.currentTime || 0, moved = at - lastTrack;
  lastBeat = now; lastTrack = at;
  const kind = db && daysReady ? activity() : null; if (!kind || gone <= 0) return;
  const playing = view === 'listen' && !track.paused, timer = !!session?.clock && view === 'study';
  // A long gap means the phone was asleep. Only a recording that kept playing counts for that time.
  if (gone > 5000) { if (view === 'listen' && moved > 0) addTime(kind, Math.min(gone, moved / track.playbackRate * 1000)); return; }
  if (playing || (!document.hidden && (timer || now - lastTouch < IDLE))) addTime(kind, gone);
  if (now - lastSaved > 1e4) saveDays();
}
setInterval(beat, 500);
function saveDays() {
  if (!daysChanged || !daysReady) return;
  lastSaved = performance.now(); daysChanged = false;
  write(st => st('meta').put(days, 'days')).catch(() => { daysChanged = true; });
}
const bank = () => { beat(); saveDays(); };
document.addEventListener('visibilitychange', () => { if (!db) return; if (document.hidden) bank(); else { lastTouch = performance.now(); if (view !== 'listen') lastBeat = performance.now(); } });
addEventListener('pagehide', () => { if (db) bank(); });

async function loadDays() {
  days = (await readAll('meta')).get('days') || days;
  days.byDay ||= {}; daysReady = true; lastBeat = performance.now();
}
// Days before this tab existed: worked out from the saved time of every review. A gap of more than
// 90 seconds between two reviews is not counted, so this can only be a little too low, not too high.
async function estimatePast() {
  if (!daysReady || days.since || !recordings) return;
  const start = Date.now(), log = [...(await readAll('log')).values()].map(x => [+new Date(x.at), x.id.startsWith('L-') ? 'l' : 'c']).filter(x => x[0] > 0).sort((a, b) => a[0] - b[0]);
  const add = (t, kind, ms) => { const d = past[studyDay(new Date(t))] ||= { c: 0, l: 0 }; d[kind] += ms; }, past = {};
  log.forEach(([t, kind], i) => { const gap = i ? t - log[i - 1][0] : Infinity; if (gap <= IDLE) add(t, kind, gap); });
  for (const l of recordings.levels) for (const t of l.tasks) { const s = meta.listen?.[t.id]; if (s) add(s.at, 'l', t.secs * 1000); }
  const today = studyDay();
  for (const [k, p] of Object.entries(past)) {
    const d = days.byDay[k];
    if (!d) days.byDay[k] = { ...p, est: true };
    else if (k === today) { d.c = Math.max(d.c || 0, p.c); d.l = Math.max(d.l || 0, p.l); d.est = true; }
  }
  days.since = start; daysChanged = true; saveDays();
  if (view === 'home' && tab === 'progress') home();
}
// A restored backup never lowers the time already recorded on this phone.
function mergeDays(other) {
  for (const [k, o] of Object.entries(other?.byDay || {})) {
    if (!/^\d{4}-\d\d-\d\d$/.test(k)) continue;
    const d = days.byDay[k] || {}, n = x => Number.isFinite(x) && x > 0 ? x : 0;
    days.byDay[k] = { c: Math.max(n(d.c), n(o.c)), l: Math.max(n(d.l), n(o.l)), ...(d.est || o.est ? { est: true } : {}) };
  }
  if (other?.since) days.since = Math.min(days.since || Infinity, other.since);
  daysChanged = true; saveDays();
}

/* ---------- streak ---------- */
function streak() {
  const today = studyDay(); let k = metGoal(today) ? today : shift(today, -1), now = 0, best = 0, run = 0, last = null;
  while (metGoal(k)) { now++; k = shift(k, -1); }
  for (const d of Object.keys(days.byDay).filter(metGoal).sort()) { run = last && shift(last, 1) === d ? run + 1 : 1; best = Math.max(best, run); last = d; }
  return { now, best, done: metGoal(today) };
}

/* ---------- the tab ---------- */
let month = null, picked = null;              // the month on show, and the day you tapped
const longDate = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, 12).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
function dayDetail(k) {
  const d = days.byDay[k] || {}, all = spent(k);
  return `<h3>${longDate(k)}</h3><p>${all ? `${spell(all)} of study${d.est ? ', estimated' : ''}` : k === studyDay() ? 'No study yet today' : 'No study'}</p>
    ${all ? `<dl><div><dt>Flashcards</dt><dd>${spell(d.c || 0)}</dd></div><div><dt>Listening</dt><dd>${spell(d.l || 0)}</dd></div></dl>` : ''}`;
}
function split(title, keys) {
  const c = keys.reduce((n, k) => n + (days.byDay[k].c || 0), 0), l = keys.reduce((n, k) => n + (days.byDay[k].l || 0), 0), all = c + l, pc = all ? Math.round(100 * c / all) : 0;
  return `<section class="split"><h3>${title}<span>${spell(all)}</span></h3>
    <div class="share" role="img" aria-label="${all ? `Flashcards ${pc}%, listening ${100 - pc}%` : 'No study yet'}">${all ? `<i style="flex-grow:${c}"></i><i class="l" style="flex-grow:${l}"></i>` : ''}</div>
    <dl><div><dt class="kc">Flashcards</dt><dd>${spell(c)}${all ? `<small>${pc}%</small>` : ''}</dd></div><div><dt class="kl">Listening</dt><dd>${spell(l)}${all ? `<small>${100 - pc}%</small>` : ''}</dd></div></dl></section>`;
}
function calendar() {
  const [y, m] = month.split('-').map(Number), first = new Date(y, m - 1, 1, 12), today = studyDay(), n = new Date(y, m, 0).getDate();
  const keys = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`), got = keys.filter(metGoal).length;
  const start = Object.keys(days.byDay).sort()[0]?.slice(0, 7) || today.slice(0, 7);
  return `<div class="month"><button data-act="lastmonth" aria-label="Month before" ${month <= start ? 'disabled' : ''}>${ARROW}</button>
      <h2 aria-live="polite">${first.toLocaleDateString('en-AU', { month: 'long', year: 'numeric' })}</h2><button class="next" data-act="nextmonth" aria-label="Month after" ${month >= today.slice(0, 7) ? 'disabled' : ''}>${ARROW}</button></div>
    <div class="cal"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span>
      ${keys.map((k, i) => `<button data-day="${k}" ${i ? '' : `style="grid-column:${(first.getDay() + 6) % 7 + 1}"`} class="${metGoal(k) ? 'met' : ''} ${k === today ? 'is-today' : ''} ${k === picked ? 'on' : ''}" ${k > today ? 'disabled' : ''} aria-pressed="${k === picked}" aria-label="${longDate(k)}, ${spell(spent(k))}${metGoal(k) ? ', goal met' : ''}">${i + 1}</button>`).join('')}</div>
    <p class="soft cap">${plural(got, 'day')} with 15 minutes or more this month</p>`;
}
const ARROW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 6l-6 6 6 6"/></svg>';
function progressHome() {
  bank();
  const today = studyDay(), s = streak(), t = spent(today), left = Math.max(1, Math.ceil((GOAL - t) / 6e4));
  month ||= today.slice(0, 7); picked ||= today;
  const keys = Object.keys(days.byDay), week = keys.filter(k => k > shift(today, -7) && k <= today), anyEst = keys.some(k => days.byDay[k].est);
  app.innerHTML = `<div class="page progress"><header class="top"><h1>Bilingual</h1><button class="text-btn" data-go="settings">Settings</button></header>${tabs()}
    <section class="today"><p class="count">${s.now ? `${s.now}-day streak` : 'No streak yet'}</p>
      <p class="detail">${s.done ? `Today is done: ${spell(t)}.` : s.now ? `Study ${plural(left, 'more minute')} today to keep it going.` : `Study ${t ? plural(left, 'more minute') : '15 minutes'} today to start one.`}${s.best > s.now ? ` Your best is ${plural(s.best, 'day')}.` : ''}</p>
      <div class="goal" role="progressbar" aria-label="Today's 15 minutes" aria-valuemin="0" aria-valuemax="15" aria-valuenow="${Math.min(15, wholeMin(t))}"><i style="transform:scaleX(${s.done ? 1 : t / GOAL})"></i></div></section>
    <section id="calendar">${calendar()}</section><section class="dayinfo" id="dayinfo" aria-live="polite">${dayDetail(picked)}</section>
    <h2 class="head2">Where your time goes</h2>${split('Last 7 days', week)}${split('All time', keys)}
    <p class="note">Time counts while you study or a recording plays, and stops after 90 seconds without a touch. Days start at 4 am.${anyEst ? ` Days up to ${new Date(days.since).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })} are estimated from your saved reviews.` : ''}</p></div>`;
  scrollTo(0, 0);
}
function progressTap(d) {
  const move = n => { const [y, m] = month.split('-').map(Number); month = isoDay(new Date(y, m - 1 + n, 1, 12)).slice(0, 7); $('#calendar').innerHTML = calendar(); };
  if (d.day) { picked = d.day; $('#calendar').innerHTML = calendar(); $('#dayinfo').innerHTML = dayDetail(picked); return true; }
  if (d.act === 'lastmonth') { move(-1); return true; }
  if (d.act === 'nextmonth') { move(1); return true; }
  return false;
}
