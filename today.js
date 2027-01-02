'use strict';
/* Today: the day's calendar with the tasks planned in it, and habits to tick.
 * Three panes (previous, current, next day) on a track you can swipe. */

const pager = $('#view-today'), track = $('#track');
let panes = $$('.pane', track);
let current = today();

// Repeating ones come first, by time.
const tasksOf = k => [...S.tasks.filter(t => t.day === k), ...repeatsFor(k)].sort((a, b) => a.position - b.position || timeOf(a).localeCompare(timeOf(b)));
const taskRow = (t, patch) => ({ id: t.id, day: t.day, text: t.text, done: t.done, done_at: t.done_at, position: t.position, deleted: false, ...patch, updated_at: new Date().toISOString() });
const nextPos = k => Math.max(-1, ...tasksOf(k).map(t => t.position)) + 1;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function moveTask(t, k) { commit(...taskOps(t, { day: k, position: nextPos(k) })); }
function dropTask(t) {
  const r = ruleOf(t);
  if (r) { // only this day; the rule goes on
    const { id, ...v } = r, saved = S.tasks.some(x => x.id === t.id);
    commit({ t: 'repeat', id, v: { ...v, skip: [...(v.skip || []).slice(-30), originOf(t)] } }, ...(saved ? [{ t: 'task', row: taskRow(t, { deleted: true }) }] : []));
    toast('Skipped', () => { saveRule(id, v); if (saved) commit({ t: 'task', row: taskRow(t) }); views[view].render(); });
    return;
  }
  const item = itemOf(t), time = S.times[t.id];
  if (item) { dropItem(item); return; }
  commit(...taskOps(t, { deleted: true }));
  toast('Deleted', () => { commit(...taskOps(t, {}, time)); views[view].render(); });
}
function setTask(t, done) {
  const ops = [{ t: 'task', row: taskRow(t, { done, done_at: done ? new Date().toISOString() : null }) }];
  const src = itemOf(t); // its list item stays in step
  if (src) ops.push({ t: 'todo', row: { ...src, done, done_at: done ? Date.now() : null } });
  const h = done && habitForTask(t.text);
  if (h && !ticked(h, t.day)) {
    ops.push({ t: 'tick', h: h.id, d: t.day, on: true });
    toast(`${h.name} ticked too`, () => { setTick(h, t.day, false); views[view].render(); });
  }
  commit(...ops);
}

/* ---------- Drawing ---------- */
const RING = '<svg class="ring" viewBox="0 0 40 40" aria-hidden="true"><circle class="ring-track" cx="20" cy="20" r="15.9155"/><circle class="ring-bar" cx="20" cy="20" r="15.9155" stroke-dasharray="0 100"/><circle class="ring-fill" cx="20" cy="20" r="18"/><path class="ring-check" d="M13 20.5l4.6 4.6L27.5 15"/></svg>';

function progress(k) {
  const list = tasksOf(k), hs = S.habits.filter(h => !weekly(h) || ticked(h, k));
  const all = list.length + hs.length;
  return all ? (list.filter(t => t.done).length + hs.filter(h => ticked(h, k)).length) / all : 0;
}
// Full rows where possible: 9 habits make 3×3, 8 make 4×2.
const tileCols = n => n <= 9 && n % 3 === 0 ? 3 : n % 4 === 0 ? 4 : 5;
function tileHTML(h, k) {
  const on = ticked(h, k);
  const n = weekly(h) ? weekCount(h, mondayOf(fromKey(k))) : 0;
  const met = weekly(h) && n >= h.per_week;
  return `<div class="tile tap${on ? ' on' : ''}${met && !on ? ' met' : ''}" data-h="${h.id}" role="checkbox" aria-checked="${on}" aria-label="${esc(h.name)}" tabindex="0">` +
    `<span class="tile-img"><img src="${habitImage(h)}" alt="" draggable="false"><i>${ICON.check}</i></span>` +
    `<span class="tile-word">${esc(habitWord(h))}${weekly(h) ? `<em>${n}/${h.per_week}</em>` : ''}</span></div>`;
}
const taskHTML = t => `<div class="task tap${t.done ? ' done' : ''}" data-id="${esc(t.id)}" role="checkbox" aria-checked="${!!t.done}" tabindex="0"><b>${esc(timeOf(t)) || '•'}</b><span class="text">${esc(t.text)}</span><span class="check">${ICON.check}</span></div>`;

// The day in order: all-day things, then by time, then tasks without one.
const eventsOf = k => k === dayKey(today()) ? (X.day === k ? X.events : []) : k > dayKey(today()) && X.ahead[k] || [];
const agenda = k => [...eventsOf(k), ...tasksOf(k).map(t => ({ task: t, title: t.text, time: timeOf(t) }))]
  .map((e, i) => [e.time || (e.task ? '99' : ''), i, e]).sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1]).map(x => x[2]);
const LONG = 5; // more than this would push the habits off the screen
let wholeDay = ''; // the day opened in full
function agendaHTML(k) {
  const all = agenda(k), now = new Date(), hm = k === dayKey(now) ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : k === dayKey(today()) ? '~~' : '';
  const over = e => !e.task && e.time && e.time < hm; // started already
  let list = all;
  if (all.length > LONG && wholeDay !== k) { // what is over makes room first
    let room = all.length - LONG;
    list = all.filter(e => !((over(e) || (e.task && e.task.done)) && room-- > 0)).slice(0, LONG);
  }
  return all.length ? `<div class="card events">${list.map(e => e.task ? taskHTML(e.task) : `<div${over(e) ? ' class="over"' : ''}><b>${e.time || '•'}</b><span>${esc(e.title)}</span></div>`).join('')}` +
    (list.length < all.length ? `<button class="more" data-go="day" aria-label="Show the whole day">+${all.length - list.length}</button>` : '') + '</div>' : '';
}

// Yesterday's unticked daily habits. Missed tasks wait in Lists, under Planned.
function leftovers() {
  const y = dayKey(addDays(today(), -1));
  if (store.get('home.leftovers', '') === dayKey(today())) return [];
  return S.habits.filter(h => !weekly(h) && !ticked(h, y));
}
const leftoversHTML = l => `<section class="card left"><header><h2>Catch up</h2><button class="mini" data-left="close" aria-label="Hide until tomorrow">${ICON.x}</button></header>` +
  `<div class="left-habits">${l.map(h => `<button data-left="tick" data-h="${h.id}" aria-label="${esc(h.name)}, done yesterday"><img src="${habitImage(h)}" alt=""></button>`).join('')}</div></section>`;

// What's left to spend, or from 21:00 how tomorrow starts.
function glanceHTML() {
  const h = new Date().getHours(), late = h >= 21 || h < 4, tom = addDays(today(), 1), l = late ? agenda(dayKey(tom)) : [];
  const morning = l.find(e => e.time) || l[0], m = !late && moneyGlance(); // money can wait until morning
  return (morning ? `<button class="pill" data-go="tomorrow"><b>${fmt(tom, { weekday: 'short' })}${morning.time ? ' ' + esc(morning.time) : ''}</b><span>${esc(morning.title)}</span></button>` : '') +
    (m ? `<button class="pill" data-go="money">${m[0] ? `<b>${m[0]}</b>` : ''}<span>${m[1]}</span></button>` : '');
}
function drawGlance() { const g = $('.glance', panes[1]), h = glanceHTML(); if (g && g.innerHTML !== h) g.innerHTML = h; }

function renderPane(pane, d) {
  const k = dayKey(d), n = diffDays(d, today()), isToday = n === 0;
  const title = { 0: 'Today', 1: 'Tomorrow', '-1': 'Yesterday' }[n] || fmt(d, { weekday: 'long' });
  const keep = pane.dataset.key === k && $('.scroll', pane), top = keep ? keep.scrollTop : 0;
  const l = isToday && S.ready && leftovers(), warn = isToday && warningNow();
  pane.dataset.key = k;
  pane.innerHTML = '<div class="scroll">' +
    `<header class="head"><div><p>${fmt(d, { weekday: 'short', day: 'numeric', month: 'short' })}${isToday && X.weather ? ` · ${esc(X.weather)}` : ''}${warn ? ` · <b>${esc(warn)}</b>` : ''}</p><h1>${title}</h1></div>${RING}</header>` +
    agendaHTML(k) +
    (l && l.length ? leftoversHTML(l) : '') +
    (n <= 0 ? `<div class="tiles" style="--cols:${tileCols(S.habits.length)}">${S.habits.map(h => tileHTML(h, k)).join('')}</div>` : '') +
    (isToday ? `<div class="glance">${glanceHTML()}</div>` : '') +
    (isToday && X.record ? recordHTML(X.record) : '') +
    '</div>';
  $('.scroll', pane).scrollTop = top;
  drawRing(pane);
}
function drawRing(pane) {
  const r = $('.ring', pane), p = progress(pane.dataset.key);
  r.classList.toggle('zero', p === 0);
  r.classList.toggle('full', p === 1);
  $('.ring-bar', r).setAttribute('stroke-dasharray', `${(p * 100).toFixed(1)} 100`);
}
function renderToday() {
  panes.forEach((p, i) => { renderPane(p, addDays(current, i - 1)); p.inert = i !== 1; });
  paint(); updateBar();
}
function updateBar() { $('#btn-today').classList.toggle('away', diffDays(current, today()) !== 0); }

/* ---------- Paging: an interruptible spring ---------- */
let pos = 0, target = 0, vel = 0, raf = 0, lastT = 0, jump = null, g = null;
const K = 300, C = 2 * Math.sqrt(K);
const pageW = () => pager.clientWidth || innerWidth;
function paint() { track.style.transform = `translate3d(${pos - pageW()}px,0,0)`; }

function shift(dir) {
  current = jump || addDays(current, dir);
  jump = null;
  if (dir > 0) { track.append(panes[0]); panes = [panes[1], panes[2], panes[0]]; }
  else { track.prepend(panes[2]); panes = [panes[2], panes[0], panes[1]]; }
  const w = pageW();
  pos += dir * w; target += dir * w;
  if (g && g.base != null) { g.base += dir * w; g.turned += dir; }
  panes.forEach((p, i) => { p.inert = i !== 1; const d = addDays(current, i - 1); if (p.dataset.key !== dayKey(d)) renderPane(p, d); });
  updateBar();
}
function frame(t) {
  const dt = Math.min(0.034, Math.max(0.001, (t - lastT) / 1000));
  lastT = t;
  vel += (-K * (pos - target) - C * vel) * dt;
  pos += vel * dt;
  if (pos <= -pageW() / 2) shift(1); else if (pos >= pageW() / 2) shift(-1);
  if (Math.abs(pos - target) < 0.5 && Math.abs(vel) < 10) { pos = target; vel = 0; raf = 0; paint(); return; }
  paint();
  raf = requestAnimationFrame(frame);
}
function animateTo(t, v) { target = t; vel = v || 0; if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(frame); } }
function goDay(dir) {
  if (typing()) document.activeElement.blur();
  if (raf && Math.sign(target) === -dir) shift(dir); // quick repeated taps skip ahead
  animateTo(-dir * pageW(), vel);
}
function goToday() {
  const n = diffDays(today(), current);
  if (!n) { $('.scroll', panes[1]).scrollTo({ top: 0, behavior: 'smooth' }); return; }
  const dir = Math.sign(n);
  jump = today();
  renderPane(panes[dir > 0 ? 2 : 0], jump);
  goDay(dir);
}
$('#btn-prev').addEventListener('click', () => goDay(-1));
$('#btn-next').addEventListener('click', () => goDay(1));
$('#btn-today').addEventListener('click', goToday);

/* ---------- Touch: tap, long-press, swipe ---------- */
function release() { if (g) { clearTimeout(g.press); clearTimeout(g.long); if (g.el) g.el.classList.remove('pressed'); } }
pager.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button) return;
  const caught = !!raf;
  if (caught) { cancelAnimationFrame(raf); raf = 0; vel = 0; }
  const node = caught ? null : e.target.closest('.tap');
  const tapped = node && !$('[contenteditable="true"]', node) ? node : null;
  g = { id: e.pointerId, x: e.clientX, y: e.clientY, el: tapped, caught, base: null, turned: 0, mode: null, pts: [[performance.now(), e.clientX]] };
  if (tapped) {
    g.press = setTimeout(() => tapped.classList.add('pressed'), 50);
    g.long = setTimeout(() => { if (g && !g.mode) { g.mode = 'menu'; tapped.classList.remove('pressed'); longPress(tapped); } }, 460);
  }
});
pager.addEventListener('pointermove', e => {
  if (!g || e.pointerId !== g.id) return;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  if (!g.mode) {
    if (Math.abs(dx) > (g.caught ? 3 : 8) && Math.abs(dx) > Math.abs(dy)) {
      release();
      if (typing()) document.activeElement.blur();
      g.mode = 'drag'; g.x = e.clientX; g.base = pos;
      try { pager.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    } else if (Math.abs(dy) > 8) { release(); g.mode = 'scroll'; }
  }
  if (g.mode !== 'drag') return;
  const now = performance.now(), w = pageW();
  g.pts.push([now, e.clientX]);
  while (g.pts.length > 2 && now - g.pts[0][0] > 90) g.pts.shift();
  pos = Math.max(-w, Math.min(w, g.base + e.clientX - g.x));
  if (pos <= -w / 2) shift(1); else if (pos >= w / 2) shift(-1);
  paint();
});
function endTouch(e) {
  if (!g || e.pointerId !== g.id) return;
  release();
  const s = g;
  g = null;
  if (s.mode === 'drag') {
    const a = s.pts[0], b = s.pts[s.pts.length - 1], v = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0, w = pageW();
    // One swipe turns one page at most, counted from where the finger started.
    const to = pos - s.turned * w + v * 160;
    let go = v < -0.35 ? 1 : v > 0.35 ? -1 : to < -w * 0.35 ? 1 : to > w * 0.35 ? -1 : 0;
    if (s.turned && go === -s.turned) go = 0;
    animateTo((s.turned - go) * w, Math.max(-6000, Math.min(6000, v * 1000)));
  } else if (s.caught) animateTo(0);
  else if (!s.mode && e.type === 'pointerup' && s.el) tap(s.el);
}
pager.addEventListener('pointerup', endTouch);
pager.addEventListener('pointercancel', endTouch);
pager.addEventListener('contextmenu', e => {
  const node = e.target.closest('.tap');
  if (!node || $('[contenteditable="true"]', node)) return;
  e.preventDefault();
  if (e.pointerType === 'mouse') longPress(node);
});
pager.addEventListener('scroll', () => { pager.scrollLeft = 0; });
let wheel = 0, wheelLock = 0;
pager.addEventListener('wheel', e => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  e.preventDefault();
  if (Date.now() < wheelLock) return;
  wheel += e.deltaX;
  if (Math.abs(wheel) > 60) { goDay(Math.sign(wheel)); wheel = 0; wheelLock = Date.now() + 600; }
}, { passive: false });
document.addEventListener('keydown', e => {
  if (view !== 'today' || typing() || $('.menu-layer') || document.body.classList.contains('sheet-open')) return;
  const node = document.activeElement;
  if (e.key === 'ArrowRight') goDay(1);
  else if (e.key === 'ArrowLeft') goDay(-1);
  else if ((e.key === ' ' || e.key === 'Enter') && node.classList.contains('tap')) { e.preventDefault(); tap(node); }
});

/* ---------- Actions ---------- */
const taskOf = node => findTask(node.dataset.id);
function pop(node, on) {
  node.setAttribute('aria-checked', String(on));
  node.classList.remove('just-done');
  if (on) { void node.offsetWidth; node.classList.add('just-done'); }
}
function redrawTiles(pane) {
  $$('.tile', pane).forEach(n => {
    const h = S.habits.find(x => x.id === n.dataset.h), on = h && ticked(h, pane.dataset.key);
    if (!h) return;
    if (n.classList.contains('on') !== on) { n.classList.toggle('on', on); pop(n, on); }
    if (weekly(h)) { const c = weekCount(h, mondayOf(fromKey(pane.dataset.key))); $('em', n).textContent = `${c}/${h.per_week}`; n.classList.toggle('met', !on && c >= h.per_week); }
  });
  drawRing(pane);
}
// Catch up and the week counts also depend on the days next to this one.
function redrawOthers(pane) { panes.forEach(p => { if (p !== pane) renderPane(p, fromKey(p.dataset.key)); }); }
function tap(node) {
  const pane = node.closest('.pane');
  haptic();
  if (node.dataset.h) {
    const h = S.habits.find(x => x.id === node.dataset.h);
    setTick(h, pane.dataset.key, !ticked(h, pane.dataset.key));
  } else {
    const t = taskOf(node);
    if (!t) return;
    setTask(t, !t.done);
    node.classList.toggle('done', !t.done);
    pop(node, !t.done);
  }
  redrawTiles(pane); redrawOthers(pane);
}
function longPress(node) {
  if (node.dataset.h) { haptic(); held = true; openHabit(node.dataset.h); return; }
  const t = taskOf(node), k = node.closest('.pane').dataset.key;
  if (!t) return;
  const rule = ruleOf(t), past = k < dayKey(today()), dest = past ? today() : addDays(fromKey(k), 1);
  openMenu(node, [
    ['Edit', ICON.pencil, () => editInline($('.text', node), v => { renameTask(taskOf(node), v); redrawOthers(node.closest('.pane')); })],
    ...(rule ? [] : [['When', ICON.cal, () => openPlan({ task: taskOf(node) })]]),
    ...(t.id.startsWith('td-') ? [] : [['Repeat', ICON.repeat, () => openRepeat(taskOf(node))]]), // those belong to a list
    [past ? 'Move to today' : k === dayKey(today()) ? 'Move to tomorrow' : 'Move to next day', ICON.next, () => { moveTask(t, dayKey(dest)); renderToday(); }],
    [rule ? 'Skip' : 'Delete', ICON.trash, () => { dropTask(t); renderToday(); }, true],
  ]);
}

track.addEventListener('click', e => {
  const go = e.target.closest('[data-go]');
  if (go) {
    haptic();
    if (go.dataset.go === 'record') { openPlayer(X.record); return; }
    if (go.dataset.go === 'tomorrow') { goDay(1); return; }
    if (go.dataset.go === 'money') { openMoneyMonth(); return; }
    wholeDay = go.closest('.pane').dataset.key; renderToday();
    return;
  }
  const b = e.target.closest('[data-left]');
  if (!b) return;
  haptic();
  if (b.dataset.left === 'close') store.set('home.leftovers', dayKey(today()));
  else setTick(S.habits.find(h => h.id === b.dataset.h), dayKey(addDays(today(), -1)), true);
  renderToday();
});

views.today = { render: renderToday, busy: () => !!raf || !!g };
