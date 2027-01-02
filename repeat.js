'use strict';
/* Repeating tasks. Only the rule is stored: { id, text, time, dow: [6] or dom: 31, from, skip: [days] }.
 * Its days are worked out when drawn; one becomes a real task (id "rp-rule-day") once it is ticked, moved or edited. */

const lastOfMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
// The 31st means the last day in shorter months.
const falls = (r, d) => r.dom ? d.getDate() === Math.min(r.dom, lastOfMonth(d)) : (r.dow || []).includes(d.getDay());
const repeatId = (r, k) => `rp-${r.id}-${k}`;
const ruleOf = t => t.id.startsWith('rp-') && S.repeats.find(r => r.id === t.id.slice(3, -11));
const originOf = t => t.id.slice(-10); // the day it was due, wherever it was moved

function repeatsFor(k) {
  const d = fromKey(k);
  return S.repeats.filter(r => k >= r.from && falls(r, d) && !(r.skip || []).includes(k) && !S.tasks.some(t => t.id === repeatId(r, k)))
    .map(r => ({ id: repeatId(r, k), day: k, text: r.text, done: false, done_at: null, position: -1 }));
}
const findTask = id => S.tasks.find(t => t.id === id) || (id.startsWith('rp-') && repeatsFor(id.slice(-10)).find(t => t.id === id));
const timeOf = t => (ruleOf(t) || {}).time || S.times[t.id] || '';

// Missed in the last week: once each, and not when it is due again today.
function missedRepeats() {
  const t = today(), seen = new Set(), out = [];
  for (let n = 1; n <= 7; n++) for (const x of repeatsFor(dayKey(addDays(t, -n)))) {
    const r = ruleOf(x);
    if (!seen.has(r.id) && !falls(r, t)) out.push(x);
    seen.add(r.id);
  }
  return out;
}

const saveRule = (id, v) => commit({ t: 'repeat', id, v });
const bare = ({ id, ...v }) => v;

/* ---------- Sheet: never, weekly, monthly, and a time ---------- */
function openRepeat(task) {
  const t = { ...task }, d = fromKey(t.day), was = ruleOf(t), id = t.id.startsWith('rp-') ? t.id.slice(3, -11) : newId();
  const now = () => S.repeats.find(r => r.id === id);
  let last = was ? bare(was) : { text: t.text, time: timeOf(t) };
  const set = patch => {
    haptic();
    const ops = [], own = `rp-${id}-${t.day}`;
    if (t.id !== own) { // a normal or moved task: from now on it is this day's one
      if (t.id.startsWith('rp-')) last = { ...last, skip: [...(last.skip || []), originOf(t)] };
      ops.push(...taskOps(t, { deleted: true })); // its event goes too
      Object.assign(t, { id: own, position: -1 });
      ops.push({ t: 'task', row: taskRow(t) });
    }
    last = { ...last, ...patch, from: dayKey(today()) };
    commit(...ops, { t: 'repeat', id, v: last });
    sheetRefresh();
  };
  const never = () => {
    if (!now()) return;
    haptic();
    const one = findTask(t.id) || t, time = timeOf(one);
    commit({ t: 'repeat', id, v: null });
    commit(...taskOps(one, {}, time)); // this one stays, as a normal task
    sheetRefresh();
  };
  openSheet('Repeat', () => {
    const r = now(), kind = !r ? 'no' : r.dom ? 'month' : 'week';
    const week = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(d), i));
    return [
      segmented([['no', 'Never'], ['week', 'Weekly'], ['month', 'Monthly']], kind, v => {
        if (v === kind) return;
        if (v === 'no') never(); else set(v === 'week' ? { dow: [d.getDay()], dom: null } : { dom: d.getDate(), dow: null });
      }),
      kind === 'week' && el('div', { class: 'card days' }, week.map(x => {
        const n = x.getDay(), on = r.dow.includes(n);
        return el('button', { class: 'dot' + (on ? ' on' : ''), 'aria-pressed': String(on), 'aria-label': fmt(x, { weekday: 'long' }),
          onclick: () => { const dow = on ? r.dow.filter(y => y !== n) : [...r.dow, n]; if (dow.length) set({ dow }); } }, fmt(x, { weekday: 'narrow' }));
      })),
      r && el('div', { class: 'card rows' },
        kind === 'month' && el('div', { class: 'line' }, 'Day', el('div', { class: 'num' },
          el('button', { 'aria-label': 'Earlier', disabled: r.dom <= 1, onclick: () => set({ dom: r.dom - 1 }) }, '−'),
          el('b', null, r.dom >= 31 ? 'Last' : r.dom),
          el('button', { 'aria-label': 'Later', disabled: r.dom >= 31, onclick: () => set({ dom: r.dom + 1 }) }, '+'))),
        el('label', { class: 'line' }, 'Time', el('input', { type: 'time', value: r.time || '', onchange: e => { last = { ...last, time: e.target.value }; saveRule(id, last); } }))),
    ];
  });
}
