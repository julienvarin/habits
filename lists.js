'use strict';
/* Lists: Planned (everything with a day) first, then one pill per list. */

const listsEl = $('#view-lists');
const listName = t => (t.kind === 'stress' || !t.label ? 'Inbox' : t.label);
const justDone = new Set(); // ticked in this visit: stays visible, struck through
const PLANNED = '*', FIRST = 'groceries'; // FIRST comes right after Planned, also when empty
let list = PLANNED;
let removing = false; // pills show their cross
// What is being typed, kept until it is added. No day yet: today in Planned, none in a list.
let draft = store.get('home.draft', null) || { text: '' };
const keepDraft = patch => { Object.assign(draft, patch); store.set('home.draft', draft); };

// Same name in different case is the same list ("home", "Home").
function groups() {
  const by = new Map(), mine = store.get('home.newlists', []);
  for (const t of S.todos) {
    const name = listName(t), key = name.toLowerCase();
    const g = by.get(key) || { key, name, items: [], open: 0, last: 0 };
    g.items.push(t);
    if (!t.done) g.open++;
    g.last = Math.max(g.last, t.created_at || 0, t.done_at || 0);
    if (name[0] !== name[0].toLowerCase()) g.name = name; // prefer the capitalised spelling
    by.set(key, g);
  }
  for (const name of mine) if (!by.has(name.toLowerCase())) by.set(name.toLowerCase(), { key: name.toLowerCase(), name, items: [], open: 0, last: Date.now() });
  if (!by.has(FIRST)) by.set(FIRST, { key: FIRST, name: FIRST, items: [], open: 0, last: 0 });
  const recent = Date.now() - 90 * 864e5, gone = store.get('home.gone', {});
  const shown = g => g.open || g.key === FIRST || (!(gone[g.key] >= g.last) && (g.key === list || (g.last > recent && g.items.length >= 5) || mine.some(n => n.toLowerCase() === g.key)));
  return [...by.values()].filter(shown).sort((a, b) => (b.key === FIRST) - (a.key === FIRST) || b.last - a.last)
    .map(g => ({ ...g, name: g.name[0].toUpperCase() + g.name.slice(1) }));
}
// The list goes, what was still open moves to Inbox. Ticked things keep their list, so Undo and history stay whole.
function removeList(g) {
  const open = g.items.filter(t => !t.done), mine = store.get('home.newlists', []), gone = store.get('home.gone', {});
  store.set('home.newlists', mine.filter(n => n.toLowerCase() !== g.key));
  store.set('home.gone', { ...gone, [g.key]: Math.max(Date.now(), g.last) });
  commit(...open.map(t => ({ t: 'todo', row: { ...t, label: null, kind: 'todo' } })));
  if (list === g.key) list = PLANNED;
  renderLists();
  toast(open.length ? `${g.name} removed, ${open.length} to Inbox` : `${g.name} removed`, () => {
    store.set('home.newlists', mine); store.set('home.gone', gone);
    commit(...open.map(t => ({ t: 'todo', row: { ...(S.todos.find(x => x.id === t.id) || t), label: t.label, kind: t.kind } })));
    renderLists();
  });
}
// Things you keep putting back on this list (groceries, packing…).
function again(g) {
  const n = new Map(), open = new Set(g.items.filter(t => !t.done).map(t => t.text.toLowerCase()));
  g.items.filter(t => t.done).forEach(t => { const k = t.text.trim().toLowerCase(); n.set(k, { text: t.text.trim(), c: (n.get(k)?.c || 0) + 1 }); });
  return [...n].filter(([k, x]) => x.c > 1 && !open.has(k)).sort((a, b) => b[1].c - a[1].c).slice(0, 10).map(([, x]) => x.text);
}

function addItem(g, text, p = { day: '' }) {
  const id = newId(), task = id => taskOps({ id, text, done: false, done_at: null }, { day: p.day, position: nextPos(p.day) }, p.time);
  if (!g && p.day) { commit(...task(id)); return; }
  if (!g) toast('In Inbox');
  const like = g && g.items[g.items.length - 1], inbox = !g || g.key === 'inbox';
  commit({ t: 'todo', row: { id, text, label: inbox ? null : like ? like.label : g.name, kind: like && like.kind !== 'stress' ? like.kind : inbox ? 'todo' : 'list', done: false, created_at: Date.now(), done_at: null } },
    ...(p.day ? task('td-' + id) : []));
}
function tickItem(item, done) {
  const t = planOf(item);
  if (t) setTask(t, done); else commit({ t: 'todo', row: { ...item, done, done_at: done ? Date.now() : null } });
}
// Hold, or right-click. `run` also gets the click that follows, which must do nothing.
function onHold(node, run, skip) {
  let timer = 0;
  const cancel = () => clearTimeout(timer);
  node.addEventListener('pointerdown', e => {
    if ((skip && e.target.closest(skip)) || $('[contenteditable="true"]', node)) return;
    const { clientX: x, clientY: y } = e;
    timer = setTimeout(run, 460);
    node.onpointermove = m => { if (Math.hypot(m.clientX - x, m.clientY - y) > 8) cancel(); };
  });
  node.addEventListener('pointerup', cancel);
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('contextmenu', e => { e.preventDefault(); if (e.pointerType === 'mouse') { cancel(); run(); } });
}

// One row, for a list item or a planned task.
function listRow({ id, text, done, when, tick, plan, rename, menu }) {
  const node = el('li', { class: 'item' + (done ? ' done' : ''), 'data-id': id },
    el('button', { class: 'item-main', role: 'checkbox', 'aria-checked': String(!!done), onclick: () => {
      if ($('[contenteditable="true"]', node)) return;
      haptic();
      if (!done) justDone.add(id);
      tick(!done);
      renderLists();
    } }, el('span', { class: 'check', html: ICON.check }), el('span', { class: 'text' }, text)),
    !done && el('button', { class: 'when', 'aria-label': when ? `Planned ${when}, change` : 'Give it a day', html: when ? esc(when) : ICON.cal, onclick: () => { haptic(); plan(); } }));
  const edit = ['Edit', ICON.pencil, () => editInline($('.text', node), v => { rename(v); renderLists(); })];
  onHold(node, () => openMenu(node, [edit, ...menu]), '.when');
  return node;
}
const itemRow = t => {
  const p = planOf(t);
  return listRow({ id: t.id, text: t.text, done: t.done, when: p && whenLabel(p), tick: done => tickItem(t, done), plan: () => openPlan({ item: t, task: p }),
    rename: v => { if (p) renameTask(p, v); else commit({ t: 'todo', row: { ...t, text: v } }); },
    menu: [['When', ICON.cal, () => openPlan({ item: t, task: p })], ['Delete', ICON.trash, () => { dropItem(t); renderLists(); }, true]] });
};
const plannedRow = t => {
  const rule = ruleOf(t), now = dayKey(today()), past = t.day < now, to = past ? today() : addDays(fromKey(t.day), 1);
  const plan = rule ? () => openRepeat(t) : () => openPlan({ task: t });
  return listRow({ id: t.id, text: t.text, done: t.done, when: whenLabel(t), tick: done => setTask(t, done), plan, rename: v => renameTask(t, v),
    menu: [...(rule ? [] : [['When', ICON.cal, plan]]), ...(t.id.startsWith('td-') ? [] : [['Repeat', ICON.repeat, () => openRepeat(t)]]),
      [past ? 'Move to today' : t.day === now ? 'Move to tomorrow' : 'Move to next day', ICON.next, () => { moveTask(t, dayKey(to)); renderLists(); }],
      [rule ? 'Skip' : 'Delete', ICON.trash, () => { dropTask(t); renderLists(); }, true]] });
};

function adder(g) {
  const plan = () => { const now = dayKey(today()), day = draft.day === '' || draft.day >= now ? draft.day : g ? '' : now; return { day, time: day ? draft.time || usualTime(day) : '' }; };
  const input = el('input', { value: draft.text, placeholder: 'Add', 'aria-label': g ? `Add to ${g.name}` : 'Add a task', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'enter' });
  const host = el('div'), save = el('button', { type: 'button', class: 'mini go', 'aria-label': 'Add', html: ICON.check, onclick: () => submit(false) });
  const draw = () => host.replaceChildren(planPicker(plan(), p => { keepDraft(p); draw(); }));
  const row = el('li', { class: 'adder' }, el('label', { class: 'add' }, el('span', { class: 'plus', html: ICON.plus }), input, save), host);
  const open = () => row.classList.toggle('open', !!draft.text || row.contains(document.activeElement));
  const submit = refocus => {
    const v = draft.text.trim();
    if (!v) return false;
    const p = plan();
    draft = {}; keepDraft({ text: '' });
    addItem(g, v, p); haptic(); renderLists();
    if (refocus) $('.add input', listsEl).focus();
    return true;
  };
  input.addEventListener('input', () => { keepDraft({ text: input.value }); open(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!submit(true)) input.blur(); } });
  row.addEventListener('focusin', e => {
    open();
    // The phone's keyboard covers the lower half: keep the days above it.
    if (e.target === input && row.getBoundingClientRect().bottom > innerHeight * .55) row.scrollIntoView({ block: 'start' });
  });
  row.addEventListener('focusout', () => setTimeout(open, 300)); // after the tap that caused it has landed
  row.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // the keyboard stays up
  draw(); open();
  return row;
}

function pillFor(key, name, count, g) {
  const fixed = !g || [FIRST, 'inbox'].includes(key);
  const go = el('button', { class: 'pill', 'aria-pressed': String(key === list), onclick: () => {
    haptic();
    if (removing) { removing = false; renderLists(); return; }
    list = key; justDone.clear(); if (!draft.text) draft = { text: '' };
    renderLists();
  }, onkeydown: e => { if (!fixed && ['Delete', 'Backspace'].includes(e.key)) removeList(g); } }, name, count ? el('b', null, count) : null);
  onHold(go, () => { held = true; haptic(); removing = true; $('.pills', listsEl).classList.add('removing'); });
  return el('div', { class: 'pill-box' }, go, !fixed && el('button', { class: 'drop', 'aria-label': `Remove ${name}`, html: ICON.x, onclick: () => { haptic(); removeList(g); } }));
}

function renderLists() {
  const gs = groups(), g = gs.find(x => x.key === list), plans = planned();
  if (!g) list = PLANNED;
  const rows = g ? g.items.filter(t => !t.done || justDone.has(t.id)).map(itemRow) : plans.map(plannedRow);
  const chips = g ? again(g) : [];
  listsEl.replaceChildren(el('div', { class: 'inner' },
    el('h1', null, 'Lists'),
    el('div', { class: 'pills' + (removing ? ' removing' : '') },
      pillFor(PLANNED, 'Planned', plans.filter(t => !t.done).length), gs.map(x => pillFor(x.key, x.name, x.open, x)),
      el('button', { class: 'pill', 'aria-label': 'New list', html: ICON.plus, onclick: newList })),
    el('ul', { class: 'card items' }, rows, adder(g)),
    chips.length ? el('div', { class: 'chips' }, chips.map(c => el('button', { class: 'chip', onclick: () => { haptic(); addItem(g, c); renderLists(); } }, '+ ' + c))) : null));
}
// A tap anywhere else puts the crosses away.
listsEl.addEventListener('click', e => { if (removing && !e.target.closest('.pills')) { removing = false; $('.pills', listsEl).classList.remove('removing'); } });
function newList() {
  openSheet('New list', () => el('form', { onsubmit: e => {
    e.preventDefault();
    const name = $('input', e.target).value.trim();
    if (!name) return;
    store.set('home.newlists', [...store.get('home.newlists', []), name]);
    const { [name.toLowerCase()]: _, ...gone } = store.get('home.gone', {});
    store.set('home.gone', gone);
    list = name.toLowerCase();
    closeSheet();
  } }, el('input', { class: 'field', placeholder: 'Name', 'aria-label': 'Name', autocomplete: 'off' }), el('button', { class: 'btn pri wide' }, 'Create')));
  $('#sheet-body input').focus();
}

views.lists = { render: renderLists };
