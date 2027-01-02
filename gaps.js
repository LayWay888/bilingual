'use strict';
/* When each card comes back. FSRS estimates how well each card is remembered; the rules here decide the gap.
   Chosen by simulating daily study up to the exam, for typical and forgetful learners:
   - Good aims for 93% recall, then 95% on exam cards once all of them have been met. Before the exam no gap is longer than about a month (the best gap for a test ten months away).
   - Hard means "I half forgot". The card returns the next day whatever its history, then its gaps build up again quickly.
   - Easy keeps the longer gaps, so cards already known stay out of the way. */
window.Gaps = (() => {
  const { fsrs, State, Rating } = window.FSRS, DAY = 864e5;
  const RULES = { other: { good: 0.93, easy: 0.9, cap: 90 }, exam: { good: 0.93, easy: 0.9, cap: 30 }, hold: { good: 0.95, easy: 0.93, cap: 30 } };
  const EASY_CAP = 1.5, HARD_DAYS = 1;
  const made = {}, aim = t => made[t] ||= fsrs({ request_retention: t, maximum_interval: 365, enable_fuzz: true, learning_steps: ['10m'], relearning_steps: ['10m'] });
  // Cards at the longest gap are spread over 15% of it, so they do not all return on one day.
  const longest = (p, rule) => Math.round(rule.cap * (1 - 0.15 * ((p.reps * 37 + Math.round(p.stability * 1000)) % 100) / 100));
  const after = (x, days, now) => ({ ...x, card: { ...x.card, due: new Date(+now + days * DAY), scheduled_days: days } });

  function options(p, now, stage) {
    const rule = RULES[stage], out = { ...aim(rule.good).repeat(p, now) }, top = longest(p, rule);
    out[Rating.Easy] = aim(rule.easy).repeat(p, now)[Rating.Easy];
    const days = r => out[r].card.scheduled_days, set = (r, d) => { if (d !== days(r)) out[r] = after(out[r], d, now); };
    if (p.state === State.Review) {
      // Hard sits halfway between remembering and forgetting, so the next Good moves back towards the usual gap.
      const memory = Math.min(p.stability, Math.sqrt(out[Rating.Again].card.stability * p.stability));
      out[Rating.Hard] = { ...out[Rating.Hard], card: { ...out[Rating.Hard].card, stability: Math.max(0.5, memory) } };
      set(Rating.Hard, HARD_DAYS); set(Rating.Good, Math.max(HARD_DAYS + 1, Math.min(days(Rating.Good), top)));
    }
    if (out[Rating.Good].card.state === State.Review) set(Rating.Easy, Math.max(days(Rating.Good) + 1, Math.min(days(Rating.Easy), Math.round(top * EASY_CAP))));
    return out;
  }

  // Once, for cards rated before these rules: bring their dates forward, never back. Cards that
  // become due at once are shared over a week, least remembered first.
  function bringForward(cards, lastRating, stageOf, now) {
    const out = [], late = [];
    for (const [id, p] of cards) {
      if (p.state !== State.Review || !p.last_review) continue;
      const rule = RULES[stageOf(id)], r = lastRating.get(id), easy = r === Rating.Easy;
      const gap = r === Rating.Hard ? HARD_DAYS : Math.min(aim(easy ? rule.easy : rule.good).next_interval(p.stability, 0), Math.round(longest(p, rule) * (easy ? EASY_CAP : 1)));
      const due = +p.last_review + gap * DAY;
      if (due >= +p.due) continue;
      (due < +now ? late : out).push([id, { ...p, due: new Date(due), scheduled_days: gap }]);
    }
    const left = p => aim(0.9).get_retrievability(p, now, false), each = Math.max(20, Math.ceil(late.length / 7));
    late.map(x => [x, lastRating.get(x[0]) === Rating.Hard ? 0 : 1, left(x[1])]).sort((a, b) => a[1] - b[1] || a[2] - b[2])
      .forEach(([[id, p]], i) => out.push([id, { ...p, due: new Date(Math.min(+cards.get(id).due, +now + Math.floor(i / each) * DAY)) }]));
    return out;
  }
  return { options, bringForward };
})();
