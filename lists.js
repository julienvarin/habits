'use strict';
/* Lists: everything that isn't for today. The sun sends an item to Today. */

const listsEl = $('#view-lists');
const listName = t => (t.kind === 'stress' || !t.label ? 'Inbox' : t.label);
const justDone = new Set(); // ticked in this visit: stays visible, struck through
let list = store.get('home.list', '');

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
  const recent = Date.now() - 90 * 864e5;
  return [...by.values()].filter(g => g.open || g.key === list || (g.last > recent && g.items.length >= 5) || mine.some(n => n.toLowerCase() === g.key)).sort((a, b) => b.last - a.last)
    .map(g => ({ ...g, name: g.name[0].toUpperCase() + g.name.slice(1) }));
}
// Things you keep putting back on this list (groceries, packing…).
function again(g) {
  const n = new Map(), open = new Set(g.items.filter(t => !t.done).map(t => t.text.toLowerCase()));
  g.items.filter(t => t.done).forEach(t => { const k = t.text.trim().toLowerCase(); n.set(k, { text: t.text.trim(), c: (n.get(k)?.c || 0) + 1 }); });
  return [...n].filter(([k, x]) => x.c > 1 && !open.has(k)).sort((a, b) => b[1].c - a[1].c).slice(0, 10).map(([, x]) => x.text);
}

function addItem(g, text) {
  const like = g.items[g.items.length - 1];
  const inbox = g.key === 'inbox';
  commit({ t: 'todo', row: { id: newId(), text, label: inbox ? null : like ? like.label : g.name, kind: like && like.kind !== 'stress' ? like.kind : inbox ? 'todo' : 'list', done: false, created_at: Date.now(), done_at: null } });
}

function renderLists() {
  const gs = groups();
  const g = gs.find(x => x.key === list) || gs[0] || { key: 'inbox', name: 'Inbox', items: [], open: 0 };
  list = g.key;
  const now = dayKey(today());
  const onToday = id => S.tasks.some(t => t.id === 'td-' + id && t.day === now);
  const items = g.items.filter(t => !t.done || justDone.has(t.id));
  const pillsAt = $('.pills', listsEl) ? $('.pills', listsEl).scrollLeft : 0;

  const row = t => {
    const node = el('li', { class: 'item' + (t.done ? ' done' : ''), 'data-id': t.id },
      el('button', { class: 'item-main', role: 'checkbox', 'aria-checked': String(!!t.done), onclick: () => {
        if ($('[contenteditable="true"]', node) || node.dataset.held) return;
        const done = !t.done;
        haptic();
        if (done) justDone.add(t.id);
        commit({ t: 'todo', row: { ...t, done, done_at: done ? Date.now() : null } });
        renderLists();
      } }, el('span', { class: 'check', html: ICON.check }), el('span', { class: 'text' }, t.text)),
      !t.done && el('button', { class: 'sun' + (onToday(t.id) ? ' on' : ''), 'aria-label': 'Do today', 'aria-pressed': String(onToday(t.id)), html: ICON.sun, onclick: () => {
        haptic();
        const on = S.tasks.find(x => x.id === 'td-' + t.id && x.day === now);
        if (on) commit({ t: 'task', row: taskRow(on, { deleted: true }) });
        else { addTask(now, t.text, 'td-' + t.id); toast('Added to Today'); }
        renderLists();
      } }));
    let hold = 0;
    const menu = () => openMenu(node, [
      ['Edit', ICON.pencil, () => editInline($('.text', node), v => { commit({ t: 'todo', row: { ...t, text: v } }); renderLists(); })],
      ['Delete', ICON.trash, () => { commit({ t: 'todoDel', id: t.id }); renderLists(); toast('Deleted', () => { commit({ t: 'todo', row: t }); renderLists(); }); }, true],
    ]);
    const cancel = () => clearTimeout(hold);
    node.addEventListener('pointerdown', e => {
      if (e.target.closest('.sun') || $('[contenteditable="true"]', node)) return;
      delete node.dataset.held;
      const { clientX: x, clientY: y } = e;
      hold = setTimeout(() => { node.dataset.held = 1; menu(); setTimeout(() => delete node.dataset.held, 600); }, 460);
      node.onpointermove = m => { if (Math.hypot(m.clientX - x, m.clientY - y) > 8) cancel(); };
    });
    node.addEventListener('pointerup', cancel);
    node.addEventListener('pointercancel', cancel);
    node.addEventListener('contextmenu', e => { e.preventDefault(); if (e.pointerType === 'mouse') menu(); });
    return node;
  };

  const input = el('input', { placeholder: 'Add', 'aria-label': `Add to ${g.name}`, autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'enter' });
  const submit = refocus => {
    const v = input.value.trim();
    if (!v) return false;
    input.value = '';
    addItem(g, v); haptic(); renderLists();
    if (refocus) $('.add input', listsEl).focus();
    return true;
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!submit(true)) input.blur(); } });
  input.addEventListener('blur', () => { if (input.isConnected) setTimeout(() => submit(false)); });

  const chips = again(g);
  listsEl.replaceChildren(el('div', { class: 'inner' },
    el('h1', null, 'Lists'),
    el('div', { class: 'pills' },
      gs.map(x => el('button', { class: 'pill', 'aria-pressed': String(x.key === g.key), onclick: () => { haptic(); list = x.key; store.set('home.list', list); justDone.clear(); renderLists(); } }, x.name, x.open ? el('b', null, x.open) : null)),
      el('button', { class: 'pill', 'aria-label': 'New list', html: ICON.plus, onclick: newList })),
    el('ul', { class: 'card items' }, items.map(row), el('li', null, el('label', { class: 'add' }, el('span', { class: 'plus', html: ICON.plus }), input))),
    chips.length ? el('div', { class: 'chips' }, chips.map(c => el('button', { class: 'chip', onclick: () => { haptic(); addItem(g, c); renderLists(); } }, '+ ' + c))) : null));
  $('.pills', listsEl).scrollLeft = pillsAt;
}
function newList() {
  openSheet('New list', () => el('form', { onsubmit: e => {
    e.preventDefault();
    const name = $('input', e.target).value.trim();
    if (!name) return;
    store.set('home.newlists', [...store.get('home.newlists', []), name]);
    list = name.toLowerCase(); store.set('home.list', list);
    closeSheet();
  } }, el('input', { class: 'field', placeholder: 'Name', 'aria-label': 'Name', autocomplete: 'off' }), el('button', { class: 'btn pri wide' }, 'Create')));
  $('#sheet-body input').focus();
}

views.lists = { render: renderLists };
