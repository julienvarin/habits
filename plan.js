'use strict';
/* Planned tasks: a day and a time, one hour long. Each is also an event in Google Calendar.
 * The time is kept in the private `prefs` table (`time:<task id>`), because `tasks` only has a day.
 * A list item that gets a day keeps its place in the list; its task is "td-<item id>". */

const PLAN_TIMES = ['09:00', '12:00', '18:00', '20:00'];
// 18:00, or the next full hour once that has passed today.
function usualTime(k) {
  const n = new Date();
  return k === dayKey(n) && n.getHours() >= 18 ? `${pad(Math.min(23, n.getHours() + 1))}:00` : '18:00';
}
const lastWeek = () => dayKey(addDays(today(), -7));
const itemOf = t => t.id.startsWith('td-') ? S.todos.find(x => 'td-' + x.id === t.id) : undefined;
const planOf = item => S.tasks.find(t => t.id === 'td-' + item.id && t.day >= lastWeek());

// Everything one change to a task needs: the task, its time, and its event. Repeating ones have their time in the rule, and no event.
function taskOps(t, patch = {}, time = S.times[t.id] || '') {
  const row = taskRow(t, patch), was = S.times[t.id] || '', now = row.deleted ? '' : time, ops = [{ t: 'task', row }];
  if (ruleOf(t)) return ops;
  if (now !== was) ops.push({ t: 'time', id: t.id, v: now || null });
  if (now || was) ops.push({ t: 'event', id: t.id, v: now ? { text: row.text, day: row.day, time: now, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } : null });
  return ops;
}

// What has a day: today and later, and what was missed in the last week.
function planned() {
  const now = dayKey(today());
  return [...S.tasks.filter(t => t.day >= lastWeek() && (!t.done || justDone.has(t.id))), ...repeatsFor(now), ...missedRepeats()]
    .sort((a, b) => a.day.localeCompare(b.day) || (timeOf(a) || '99').localeCompare(timeOf(b) || '99') || a.position - b.position);
}
function whenLabel(t) {
  const n = diffDays(fromKey(t.day), today()), time = timeOf(t);
  if (n < 0) return fmt(fromKey(t.day), { day: 'numeric', month: 'short' });
  if (!n) return time || 'Today';
  return `${fmt(fromKey(t.day), n < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' })} ${time}`.trim();
}

function renameTask(t, text) {
  const r = ruleOf(t), item = itemOf(t), ops = [];
  if (r) { const { id, ...o } = r; ops.push({ t: 'repeat', id, v: { ...o, text } }); }
  if (S.tasks.some(x => x.id === t.id)) ops.push(...taskOps(t, { text }));
  if (item) ops.push({ t: 'todo', row: { ...item, text } });
  commit(...ops);
}
// The list item goes with its plan, and both come back with Undo.
function dropItem(item) {
  const t = S.tasks.find(x => x.id === 'td-' + item.id), time = t && S.times[t.id];
  commit({ t: 'todoDel', id: item.id }, ...(t ? taskOps(t, { deleted: true }) : []));
  toast('Deleted', () => { commit({ t: 'todo', row: item }, ...(t ? taskOps(t, {}, time) : [])); views[view].render(); });
}

/* ---------- Picking a day and a time ---------- */
// p: { day, time }, no day means just a list item. set() gets the new one.
function planPicker(p, set) {
  const chip = (label, on, next) => el('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), onclick: () => { haptic(); set(next); } }, label);
  // The phone's own picker, behind a chip.
  const other = (type, label, on, value, next) => el('label', { class: 'chip other' + (on ? ' on' : '') }, label,
    el('input', { type, value, 'aria-label': type === 'date' ? 'Other day' : 'Other time', min: type === 'date' && dayKey(today()), onclick: e => { try { e.target.showPicker(); } catch { /* opens by itself */ } }, onchange: e => { if (e.target.value) set(next(e.target.value)); } }));
  const days = [['', 'No day'], ...[0, 1, 2, 3].map(n => { const d = addDays(today(), n); return [dayKey(d), ['Today', 'Tomorrow'][n] || fmt(d, { weekday: 'short' })]; })];
  const on = day => ({ day, time: day ? p.time || usualTime(day) : '' });
  const odd = p.day && !days.some(([k]) => k === p.day), late = p.time && !PLAN_TIMES.includes(p.time);
  return el('div', { class: 'plan' },
    el('div', { class: 'chips' }, days.map(([k, label]) => chip(label, k === p.day, on(k))), other('date', odd ? fmt(fromKey(p.day), { weekday: 'short', day: 'numeric', month: 'short' }) : 'Other', odd, p.day, on)),
    p.day && el('div', { class: 'chips' }, PLAN_TIMES.map(t => chip(t, t === p.time, { ...p, time: t })), other('time', late ? p.time : 'Other', late, p.time, time => ({ ...p, time }))));
}

// For something that exists already: each tap saves.
function openPlan({ task, item }) {
  const id = task ? task.id : 'td-' + item.id, text = (task || item).text;
  const now = () => S.tasks.find(t => t.id === id && t.day >= lastWeek());
  let made = null; // the list item a task without one becomes when it loses its day
  openSheet(text, () => {
    const t = now();
    return planPicker({ day: t ? t.day : '', time: t ? timeOf(t) : '' }, p => {
      if (p.day) {
        const base = t || { id, text, done: false, done_at: null };
        commit(...taskOps(base, { day: p.day, position: t && t.day === p.day ? t.position : nextPos(p.day) }, p.time), ...(made ? [{ t: 'todoDel', id: made }] : []));
        made = null;
      } else if (t) {
        const keep = itemOf(t) ? [] : [{ t: 'todo', row: { id: made = newId(), text, label: null, kind: 'todo', done: false, created_at: Date.now(), done_at: null } }];
        commit(...taskOps(t, { deleted: true }), ...keep);
        if (keep.length) toast('In Inbox');
      }
      sheetRefresh();
    });
  });
}
