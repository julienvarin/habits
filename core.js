'use strict';
/* Shared pieces: state, offline queue, dates, sheet, menu, toast. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(3).filter(x => x != null && x !== false));
  return e;
};
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
};
const svg = (d, cls) => `<svg class="i ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  check: svg('<path d="M5 12.500l4.5 4.500L19 7.5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  left: svg('<path d="M15 5l-7 7 7 7"/>'),
  right: svg('<path d="M9 5l7 7-7 7"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2M12 19.500v2M2.5 12h2M19.5 12h2M5.3 5.300l1.400 1.400M17.3 17.300l1.400 1.400M5.3 18.700l1.400-1.400M17.3 6.700l1.400-1.400"/>'),
  pencil: svg('<path d="M16.5 3.500l4 4L8 20H4v-4z"/>'),
  cal: svg('<rect x="4" y="5.500" width="16" height="15" rx="4"/><path d="M4 10.500h16M8.500 3v4M15.500 3v4"/>'),
  next: svg('<path d="M4 12h15M13 6l6 6-6 6"/>'),
  trash: svg('<path d="M4 7h16M9 7V4.500h6V7M6.5 7l1 13h9l1-13"/>'),
  repeat: svg('<path d="M4 11V9.5a3 3 0 0 1 3-3h12M16 3.5l3 3-3 3M20 13v1.500a3 3 0 0 1-3 3H5M8 20.500l-3-3 3-3"/>'),
  up: svg('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  down: svg('<path d="M12 5v14M6 13l6 6 6-6"/>'),
};

/* ---------- Dates ---------- */
const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
// The day ends when you go to bed, not at midnight: before 4:00 it is still yesterday.
const today = () => { const d = new Date(); d.setHours(d.getHours() - 4); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const diffDays = (a, b) => Math.round((a - b) / 864e5);
const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
const fmt = (d, o) => d.toLocaleDateString('en-GB', o);

/* ---------- State + offline queue ----------
 * Every change is applied to `S` at once, cached on the device, and queued.
 * The queue is sent in order; it survives restarts and being offline. */
const CACHE = 'home.cache.v1', QUEUE = 'home.queue.v1', MONEY = 'home.money.v1';
const S = { habits: [], entries: new Set(), todos: [], tasks: [], repeats: [], times: {}, ready: false };
let queue = store.get(QUEUE, []);
let sending = false, sent = 0;

// Ticks still waiting in the previous version's queue.
for (const o of store.get('habits.queue.v2', [])) queue.push({ t: 'tick', h: o.habit_id, d: o.date, on: o.t === 'tick' });
try { localStorage.removeItem('habits.queue.v2'); } catch { /* ignore */ }

const upsertInto = (list, row) => { const i = list.findIndex(x => x.id === row.id); if (i < 0) list.push({ ...row }); else list[i] = { ...list[i], ...row }; };
function applyOp(op) {
  switch (op.t) {
    case 'tick': S.entries[op.on ? 'add' : 'delete'](op.h + '|' + op.d); break;
    case 'task':
      if (op.row.deleted) S.tasks = S.tasks.filter(t => t.id !== op.row.id); else upsertInto(S.tasks, op.row);
      break;
    case 'todo': upsertInto(S.todos, op.row); break;
    case 'todoDel': S.todos = S.todos.filter(t => t.id !== op.id); break;
    case 'repeat':
      S.repeats = S.repeats.filter(r => r.id !== op.id);
      if (op.v) S.repeats.push({ ...op.v, id: op.id });
      break;
    case 'time': if (op.v) S.times[op.id] = op.v; else delete S.times[op.id]; break;
    case 'habit':
      upsertInto(S.habits, op.row);
      S.habits = S.habits.filter(h => !h.archived).sort((a, b) => a.sort_order - b.sort_order);
      break;
  }
}
function saveCache() { store.set(CACHE, { habits: S.habits, entries: [...S.entries], todos: S.todos, tasks: S.tasks, repeats: S.repeats, times: S.times }); }
function setState(d) {
  S.habits = d.habits; S.entries = new Set(d.entries); S.todos = d.todos; S.tasks = d.tasks; S.repeats = d.repeats || []; S.times = d.times || {}; S.ready = true;
  queue.forEach(applyOp);
}
const opKey = op => [op.t.replace('Del', ''), op.h, op.d, op.id || (op.row && op.row.id), op.k].join('|');

function commit(...ops) {
  for (const op of ops) {
    applyOp(op);
    // A newer change to the same thing takes the place of one that hasn't left yet,
    // so a new habit still goes out before its ticks.
    const waiting = (q, i) => !(i === 0 && sending) && opKey(q) === opKey(op), at = queue.findIndex(waiting);
    queue = queue.filter((q, i) => !waiting(q, i));
    queue.splice(at < 0 ? queue.length : at, 0, op);
  }
  store.set(QUEUE, queue);
  saveCache();
  flush();
}

async function flush() {
  if (sending || !queue.length || !auth.isSignedIn()) return;
  sending = true;
  const away = new Set(); // Discogs or Google not answering must not hold up the rest
  try {
    while (queue.length) {
      const op = queue[0];
      try { await db.send(op); } catch (e) {
        // Rejected for good: drop it, so it can't block the rest. Anything else waits for a retry.
        if (!(e.status >= 400 && e.status < 500) || [401, 408, 429].includes(e.status)) {
          if (!['tag', 'event'].includes(op.t)) break;
          away.add(op.t);
          const next = queue.findIndex(q => !away.has(q.t));
          if (next < 0) break;
          queue.unshift(...queue.splice(next, 1)); store.set(QUEUE, queue);
          continue;
        }
        console.error('Rejected', op, e);
        toast(op.t === 'event' ? "Couldn't reach your calendar" : "One change couldn't be saved");
      }
      queue.shift(); sent++;
      store.set(QUEUE, queue);
    }
  } finally { sending = false; }
}

let pulling = false;
async function pull() {
  if (pulling || !auth.isSignedIn()) return;
  pulling = true;
  try {
    await flush();
    for (;;) {
      const at = sent;
      const d = await db.load();
      if (at !== sent) continue; // something was saved meanwhile: read again
      setState(d); saveCache();
      break;
    }
    refresh();
  } catch (e) {
    if (!S.ready) toast(navigator.onLine ? "Couldn't load your data" : "You're offline");
  } finally { pulling = false; }
}

/* ---------- Redraw ---------- */
const views = {}; // name -> { render, busy }
let view = 'today';
const typing = () => { const a = document.activeElement; return a && $('#app').contains(a) && (a.matches('input') || a.isContentEditable); };
let refreshT = 0;
function refresh() {
  clearTimeout(refreshT);
  if (typing() || $('.menu-layer') || (views[view].busy && views[view].busy())) { refreshT = setTimeout(refresh, 700); return; }
  views[view].render();
}

/* ---------- Haptics, toast ---------- */
// iOS 18+: toggling a native switch gives a light haptic.
const hapticSwitch = el('label', { 'aria-hidden': 'true', class: 'haptic', html: '<input type="checkbox" switch tabindex="-1">' });
document.body.append(hapticSwitch);
function haptic() { try { if (navigator.vibrate) navigator.vibrate(8); else hapticSwitch.click(); } catch { /* ignore */ } }

let toastT = 0;
function toast(msg, undo) {
  const t = $('#toast');
  t.replaceChildren(el('span', null, msg), undo ? el('button', { onclick: () => { t.classList.remove('on'); undo(); } }, 'Undo') : '');
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), undo ? 5000 : 2800);
}

/* ---------- Bottom sheet ---------- */
const sheet = $('#sheet');
let sheetDraw = null, lastFocus = null;
// draw() returns the content; call sheetRefresh() to redraw it in place.
function openSheet(title, draw) {
  if (!sheet.classList.contains('open')) lastFocus = document.activeElement;
  sheetDraw = draw;
  $('#sheet-title').textContent = title;
  sheetRefresh();
  $('#sheet-body').scrollTop = 0;
  sheet.style.transform = '';
  sheet.classList.add('open');
  document.body.classList.add('sheet-open');
  $('#app').inert = true;
  setTimeout(() => { if (!sheet.contains(document.activeElement)) $('#sheet-close').focus({ preventScroll: true }); }, 60);
}
function sheetRefresh() { if (sheetDraw) $('#sheet-body').replaceChildren(...[sheetDraw()].flat().filter(Boolean)); }
function closeSheet() {
  if (!sheet.classList.contains('open')) return;
  sheetDraw = null;
  sheet.classList.remove('open', 'dragging');
  sheet.style.transform = '';
  document.body.classList.remove('sheet-open');
  $('#app').inert = false;
  if (lastFocus) lastFocus.focus({ preventScroll: true });
  views[view].render();
}
$('#dim').addEventListener('click', closeSheet);
$('#sheet-close').addEventListener('click', closeSheet);
{
  const head = $('#sheet-head');
  let s = null;
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; s = { y: e.clientY, last: e.clientY, t: performance.now(), v: 0 }; head.setPointerCapture(e.pointerId); });
  head.addEventListener('pointermove', e => {
    if (!s) return;
    const now = performance.now();
    s.v = (e.clientY - s.last) / Math.max(1, now - s.t); s.last = e.clientY; s.t = now;
    sheet.classList.add('dragging');
    sheet.style.transform = `translateY(${Math.max(0, e.clientY - s.y)}px)`;
  });
  const end = e => {
    if (!s) return;
    const dy = e.clientY - s.y, v = s.v;
    s = null;
    sheet.classList.remove('dragging');
    if (dy > 130 || (v > 0.5 && dy > 20)) closeSheet(); else sheet.style.transform = '';
  };
  head.addEventListener('pointerup', end);
  head.addEventListener('pointercancel', end);
}

/* ---------- Long-press menu ---------- */
// Lifting the finger after a long press also sends a click; ignore that one.
let held = false;
document.addEventListener('pointerdown', () => { held = false; }, true);
document.addEventListener('click', e => { if (held && e.detail) { held = false; e.stopPropagation(); e.preventDefault(); } }, true);

// items: [label, icon, run, destructive?]
function openMenu(target, items) {
  held = true;
  haptic();
  const rect = target.getBoundingClientRect();
  const clone = target.cloneNode(true);
  clone.classList.remove('pressed', 'just-done', 'appear');
  clone.classList.add('menu-preview');
  Object.assign(clone.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
  const list = el('div', { class: 'menu-list', role: 'menu' }, items.map(([label, icon, run, bad]) =>
    el('button', { role: 'menuitem', class: bad ? 'bad' : '', onclick: () => { closeMenu(); run(); }, html: icon + `<span>${esc(label)}</span>` })));
  const layer = el('div', { class: 'menu-layer' }, el('div', { class: 'menu-backdrop', onclick: closeMenu }), clone, list);
  document.body.append(layer);
  const h = list.offsetHeight, below = rect.bottom + 10 + h < innerHeight - 16;
  list.style.top = (below ? rect.bottom + 10 : Math.max(16, rect.top - 10 - h)) + 'px';
  list.style.left = Math.min(Math.max(16, rect.left), innerWidth - 16 - list.offsetWidth) + 'px';
  list.style.transformOrigin = below ? 'top left' : 'bottom left';
  list.firstChild.focus({ preventScroll: true });
}
function closeMenu() { const l = $('.menu-layer'); if (l) l.remove(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if ($('.menu-layer')) closeMenu(); else closeSheet(); } });

/* ---------- Text field editing ---------- */
function editInline(node, onSave) {
  const before = node.textContent;
  node.contentEditable = 'true';
  node.focus();
  getSelection().selectAllChildren(node);
  getSelection().collapseToEnd();
  const key = e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); node.blur(); }
    if (e.key === 'Escape') { node.textContent = before; node.blur(); }
  };
  node.addEventListener('keydown', key);
  node.addEventListener('blur', () => {
    node.removeEventListener('keydown', key);
    node.contentEditable = 'false';
    const v = node.textContent.replace(/\s+/g, ' ').trim();
    if (!v || v === before) node.textContent = before; else onSave(v);
  }, { once: true });
}

const segmented = (opts, cur, pick) => el('div', { class: 'seg', role: 'group' }, opts.map(([v, label]) =>
  el('button', { 'aria-pressed': String(v === cur), onclick: () => { haptic(); pick(v); } }, label)));

/* ---------- Appearance ---------- */
const SIZES = [20, 23, 27, 32];
const prefs = Object.assign({ size: 1, theme: 'system' }, store.get('home.prefs', {}));
function applyPrefs() {
  const r = document.documentElement;
  r.style.setProperty('--body', SIZES[prefs.size] + 'px');
  if (prefs.theme === 'system') delete r.dataset.theme; else r.dataset.theme = prefs.theme;
  store.set('home.prefs', prefs);
}
applyPrefs();
