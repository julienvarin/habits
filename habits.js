'use strict';
/* Habits: icons, streaks, and the sheets behind the chart button. */

// [name pattern, image in img/habits/] — first match wins, so specific habits come first.
const HABIT_IMAGES = [
  [/morning health|shower|douche/, 'morning-health'],
  [/(evening|night|soir).*(teeth|tooth|brush|dent)|(teeth|tooth|brush|dent).*(evening|night|soir)/, 'teeth-night'],
  [/shoulder|physio|rehab|kiné|épaule/, 'physio'], [/(run|jog|cours).*(gym|workout|sport)|(gym|workout|sport).*(run|jog)/, 'run-gym'],
  [/inspect/, 'inspect'], [/\bdig\b|vinyl|record|crate|discogs/, 'vinyl'], [/\bbed\b|sleep|dormir|coucher/, 'sleep'],
  [/read|book|lire|lecture/, 'read'], [/run|jog/, 'run'], [/meditat|breath/, 'meditate'], [/stretch|yoga|mobility/, 'stretch'],
  [/gym|workout|lift|sport|muscu|abs|plank|exercis/, 'gym'], [/walk|steps|marche/, 'walk'], [/bike|cycl|vélo/, 'bike'], [/swim|piscine/, 'swim'],
  [/water|hydrat/, 'water'], [/sugar|sweet|candy/, 'sugar'], [/smok|cigar|clope/, 'smoke'], [/alcohol|beer|wine/, 'alcohol'],
  [/coffee|café|caffeine/, 'coffee'], [/veg|fruit|salad|eat|food|meal|cook/, 'food'], [/floss|teeth|tooth|dent/, 'teeth'],
  [/skin|cream|sunscreen/, 'skin'], [/vitamin|pill|supplement/, 'vitamin'], [/journal|diary/, 'journal'], [/writ|écri|blog/, 'write'],
  [/learn|study|duolingo|langu|german|allemand/, 'learn'], [/guitar|piano|music|practice/, 'music'], [/draw|paint|dessin|art|sketch/, 'art'],
  [/code|coding|program|dev/, 'code'], [/phone|screen|social|instagram/, 'phone'], [/clean|tidy|ménage/, 'clean'], [/plant|garden/, 'plant'],
  [/dog|chien/, 'dog'], [/money|budget|save|spend/, 'money'], [/pray|grat|merci/, 'gratitude'], [/morning|wake|matin/, 'morning'],
  [/evening|night|soir/, 'evening'], [/call|family|friend/, 'call'],
];
const EMOJI_IMAGES = {
  '📚': 'read', '🏃': 'run', '🧘': 'meditate', '💪': 'gym', '🚶': 'walk', '🚴': 'bike', '🏊': 'swim', '🤸': 'stretch', '💧': 'water',
  '🥗': 'food', '🍎': 'apple', '🚭': 'smoke', '🍬': 'sugar', '☕': 'coffee', '🍷': 'alcohol', '🛏️': 'sleep', '🦷': 'teeth',
  '🧴': 'skin', '💊': 'vitamin', '✍️': 'write', '📓': 'journal', '🧠': 'learn', '🎸': 'music', '🎨': 'art', '💻': 'code', '🗣️': 'call',
  '📵': 'phone', '🧹': 'clean', '🪴': 'plant', '🐕': 'dog', '💰': 'money', '🙏': 'gratitude', '☀️': 'morning', '🌙': 'evening', '⭐': 'star',
};
function habitImage(h) {
  let img = EMOJI_IMAGES[h.icon];
  if (!img) img = (HABIT_IMAGES.find(([re]) => re.test(h.name.toLowerCase())) || [])[1];
  return `img/habits/${img || 'star'}.webp`;
}
const habitWord = h => h.short_label || h.name.split(/\s+/)[0];

const ticked = (h, k) => S.entries.has(h.id + '|' + k);
const weekly = h => h.per_week >= 1 && h.per_week <= 6;
function weekCount(h, monday) { let n = 0; for (let i = 0; i < 7; i++) if (ticked(h, dayKey(addDays(monday, i)))) n++; return n; }

// Days in a row (or weeks in a row for "N times a week"); today still open doesn't break it.
function streak(h) {
  let n = 0;
  if (weekly(h)) {
    let m = mondayOf(today());
    if (weekCount(h, m) >= h.per_week) n++;
    for (m = addDays(m, -7); weekCount(h, m) >= h.per_week; m = addDays(m, -7)) n++;
    return n;
  }
  let d = today();
  if (!ticked(h, dayKey(d))) d = addDays(d, -1);
  for (; ticked(h, dayKey(d)); d = addDays(d, -1)) n++;
  return n;
}

function setTick(h, k, on) { commit({ t: 'tick', h: h.id, d: k, on }); }

/* A task that names a habit ("run 7k", "gym x4") ticks it too. */
const STOP = new Set('work some music minutes minute before after midnight morning evening health exercises exercise sleep with the and for no'.split(' '));
const words = s => (s || '').toLowerCase().split(/[^\p{L}\d]+/u).filter(w => w.length > 2 && !STOP.has(w));
function habitForTask(text) {
  const t = new Set(words(text));
  return S.habits.find(h => [...words(h.name), ...words(h.short_label)].some(w => t.has(w)));
}

/* ---------- Overview sheet: one row per habit, one week at a time ---------- */
let weekOff = 0;
function openHabits() { weekOff = 0; openSheet('Habits', drawHabits); }
function drawHabits() {
  const mon = addDays(mondayOf(today()), weekOff * 7), now = dayKey(today());
  const days = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  const label = weekOff === 0 ? 'This week' : `${fmt(mon, { day: 'numeric', month: 'short' })} – ${fmt(days[6], { day: 'numeric', month: 'short' })}`;
  return [
    el('div', { class: 'stepper' },
      el('button', { class: 'round', 'aria-label': 'Previous week', html: ICON.left, onclick: () => { weekOff--; sheetRefresh(); } }),
      el('b', null, label),
      el('button', { class: 'round', 'aria-label': 'Next week', disabled: weekOff === 0, html: ICON.right, onclick: () => { weekOff++; sheetRefresh(); } })),
    el('div', { class: 'card week' },
      el('div', { class: 'week-row week-head' }, el('span'), days.map(d => el('i', { class: dayKey(d) === now ? 'now' : '' }, fmt(d, { weekday: 'narrow' }))), el('span')),
      S.habits.map(h => el('div', { class: 'week-row' },
        el('button', { class: 'week-img', 'aria-label': h.name, onclick: () => openHabit(h.id) }, el('img', { src: habitImage(h), alt: '' })),
        days.map(d => {
          const k = dayKey(d), on = ticked(h, k);
          return el('button', { class: 'dot' + (on ? ' on' : ''), disabled: k > now, 'aria-pressed': String(on), 'aria-label': `${h.name}, ${fmt(d, { weekday: 'long' })}`, onclick: () => { haptic(); setTick(h, k, !on); sheetRefresh(); } });
        }),
        el('b', { class: 'streak' + (streak(h) ? '' : ' zero') }, streak(h) ? streak(h) + (weekly(h) ? 'w' : 'd') : '–')))),
    el('button', { class: 'btn wide', onclick: () => openHabit(null) }, 'Add habit'),
  ];
}

/* ---------- One habit: month calendar + edit ---------- */
function openHabit(id) {
  let off = 0, armed = false;
  const fresh = () => S.habits.find(h => h.id === id);
  const save = patch => { const h = fresh(); if (h) commit({ t: 'habit', row: { ...h, ...patch } }); };
  if (!id) {
    openSheet('New habit', () => el('form', { onsubmit: e => {
      e.preventDefault();
      const name = $('input', e.target).value.trim();
      if (!name) return;
      const row = { id: crypto.randomUUID(), name, color: '#16c26b', section: null, sort_order: Math.max(0, ...S.habits.map(h => h.sort_order + 1)), archived: false, per_week: null, icon: null, short_label: null };
      commit({ t: 'habit', row });
      openHabit(row.id);
    } }, el('input', { class: 'field', placeholder: 'Name', 'aria-label': 'Name', autocomplete: 'off' }), el('button', { class: 'btn pri wide' }, 'Add')));
    $('#sheet-body input').focus();
    return;
  }
  openSheet(fresh().name, () => {
    const h = fresh();
    if (!h) return [];
    const t = today(), first = new Date(t.getFullYear(), t.getMonth() + off, 1), lead = (first.getDay() + 6) % 7;
    const n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(), now = dayKey(t);
    const i = S.habits.indexOf(h);
    const move = by => {
      const list = S.habits.slice(); list.splice(i, 1); list.splice(i + by, 0, h);
      commit(...list.map((x, j) => ({ t: 'habit', row: { ...x, sort_order: j } })));
      sheetRefresh();
    };
    return [
      el('div', { class: 'habit-hero' }, el('img', { src: habitImage(h), alt: '' }), el('div', null, el('strong', null, streak(h)), el('span', null, weekly(h) ? 'weeks in a row' : 'days in a row'))),
      el('div', { class: 'stepper' },
        el('button', { class: 'round', 'aria-label': 'Previous month', html: ICON.left, onclick: () => { off--; sheetRefresh(); } }),
        el('b', null, fmt(first, { month: 'long', year: 'numeric' })),
        el('button', { class: 'round', 'aria-label': 'Next month', disabled: off === 0, html: ICON.right, onclick: () => { off++; sheetRefresh(); } })),
      el('div', { class: 'card month' },
        Array.from({ length: lead }, () => el('span')),
        Array.from({ length: n }, (_, d) => {
          const k = dayKey(new Date(first.getFullYear(), first.getMonth(), d + 1)), on = ticked(h, k);
          return el('button', { class: 'dot' + (on ? ' on' : '') + (k === now ? ' now' : ''), disabled: k > now, 'aria-pressed': String(on), onclick: () => { haptic(); setTick(h, k, !on); sheetRefresh(); } }, d + 1);
        })),
      el('div', { class: 'card rows' },
        el('label', { class: 'line' }, 'Name', el('input', { value: h.name, onchange: e => { const v = e.target.value.trim(); if (v) { save({ name: v }); $('#sheet-title').textContent = v; } } })),
        el('label', { class: 'line' }, 'Short', el('input', { value: habitWord(h), maxlength: 10, onchange: e => save({ short_label: e.target.value.trim() || null }) })),
        el('div', { class: 'line' }, 'Times a week', el('div', { class: 'num' },
          el('button', { 'aria-label': 'Fewer', onclick: () => { save({ per_week: Math.max(1, (h.per_week || 7) - 1) }); sheetRefresh(); } }, '−'),
          el('b', null, h.per_week || 7),
          el('button', { 'aria-label': 'More', onclick: () => { const v = (h.per_week || 7) + 1; save({ per_week: v >= 7 ? null : v }); sheetRefresh(); } }, '+'))),
        el('div', { class: 'line' }, 'Icon', el('div', { class: 'icons' }, [...new Set(Object.values(EMOJI_IMAGES))].map(img => {
          const emoji = Object.keys(EMOJI_IMAGES).find(e => EMOJI_IMAGES[e] === img);
          return el('button', { 'aria-label': img, 'aria-pressed': String(habitImage(h).includes(`/${img}.webp`)), onclick: () => { save({ icon: emoji }); sheetRefresh(); } }, el('img', { src: `img/habits/${img}.webp`, alt: '', loading: 'lazy' }));
        }))),
        el('div', { class: 'line' }, 'Order', el('div', { class: 'num' },
          el('button', { 'aria-label': 'Move up', disabled: i === 0, html: ICON.up, onclick: () => move(-1) }),
          el('button', { 'aria-label': 'Move down', disabled: i === S.habits.length - 1, html: ICON.down, onclick: () => move(1) })))),
      el('button', { class: 'btn wide bad', onclick: () => {
        if (!armed) { armed = true; sheetRefresh(); return; }
        save({ archived: true });
        closeSheet();
        toast('Archived', () => { commit({ t: 'habit', row: { ...h, archived: false } }); refresh(); });
      } }, armed ? 'Tap again to archive' : 'Archive'),
    ];
  });
}
