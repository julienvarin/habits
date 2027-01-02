'use strict';
/* Money: what's left until payday, where it went, what was kept.
 * Payments and rules come from the private `money` table. */

const E = window.MoneyEngine, moneyEl = $('#view-money');
const M = { cfg: null, ov: {}, rows: {}, model: null, loaded: false, tried: false };
let mTab = 'month', mSel = null, slice = null, small = false;
const STALE = 7; // days without new payments before the numbers can't be trusted
const open = new Set(), skipped = new Set();

const eur = n => (Math.round(n) < 0 ? '−' : '') + '€' + Math.abs(Math.round(n)).toLocaleString('en-US');
const eur2 = n => (n > 0 ? '+' : '') + '€' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = x => Math.round(x * 100) + '%';
const goal = () => M.ov.goal || 0.2;
const colour = c => (E.CATS[c] ? `var(--${E.CATS[c].b})` : c === 'To savings' ? 'var(--kept)' : 'var(--mut)');
const OUTSIDE = { 'To savings': 'My savings', 'Other income': 'Income', 'Left out': 'Ignore' };
const catLabel = c => OUTSIDE[c] || c;

/* ---------- Data ---------- */
function setMoney(entries) {
  M.rows = {}; M.ov = {};
  for (const { key, value } of entries) {
    if (key === 'config') M.cfg = value;
    else if (key === 'overrides') M.ov = value;
    else if (key.startsWith('rows-')) M.rows[key] = value;
  }
  M.loaded = !!M.cfg;
  if (M.loaded) { E.configure(structuredClone(M.cfg)); rebuild(); }
}
const allRows = () => Object.keys(M.rows).sort().flatMap(k => M.rows[k].map(E.unpack)).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
function rebuild() {
  M.model = E.build(allRows(), M.ov);
  if (!M.model.months.some(m => m.id === mSel)) mSel = M.model.months.length ? M.model.months.at(-1).id : null;
}
const cacheMoney = () => store.set(MONEY, [{ key: 'config', value: M.cfg }, { key: 'overrides', value: M.ov }, ...Object.entries(M.rows).map(([key, value]) => ({ key, value }))]);
async function loadMoney() {
  try {
    for (;;) {
      const at = sent, map = new Map((await db.money()).map(r => [r.key, r.value]));
      if (at !== sent) continue;
      queue.filter(o => o.t === 'money').forEach(o => map.set(o.k, o.v));
      setMoney([...map].map(([key, value]) => ({ key, value })));
      if (M.loaded) cacheMoney();
      break;
    }
  } catch { /* keep the cached copy */ }
  M.tried = true;
  if (view === 'money') refresh(); else if (view === 'today') drawGlance();
}
function saveOv(next, msg) {
  const before = M.ov;
  const put = v => { M.ov = v; commit({ t: 'money', k: 'overrides', v }); rebuild(); cacheMoney(); renderMoney(); };
  put(next);
  if (msg) toast(msg, () => { put(before); sheetRefresh(); });
}
// Tag one payment, or everything from that name.
function tag(t, cat, all) {
  const o = structuredClone(M.ov);
  if (all) {
    (o.merchant = o.merchant || {})[t.m] = cat;
    for (const x of M.model.tx) if (x.m === t.m && o.txn) delete o.txn[x.k];
  } else (o.txn = o.txn || {})[t.k] = cat;
  saveOv(o, `${t.m} → ${catLabel(cat)}`);
}
async function addCSV(file) {
  let all, inc;
  try { all = E.readN26(await file.text()); inc = E.fresh(allRows(), all); } catch (e) { toast(e.message); return; }
  if (!inc.length) { toast('Already up to date'); return; }
  // A name you sorted once gives the next ones a guess, not an answer: from here on they come back to be checked.
  const ask = { ...M.ov.ask }, soft = Object.keys(M.ov.soft || {}).filter(m => ask[m] === undefined);
  if (soft.length && M.model.last) {
    soft.forEach(m => (ask[m] = M.model.last));
    M.ov = { ...M.ov, ask };
    commit({ t: 'money', k: 'overrides', v: M.ov });
  }
  const touched = new Set();
  inc.forEach(t => { const k = 'rows-' + t.d.slice(0, 7); (M.rows[k] = (M.rows[k] || []).slice()).push(E.pack(t)); touched.add(k); });
  commit(...[...touched].map(k => ({ t: 'money', k, v: M.rows[k] })));
  mSel = null; slice = null;
  rebuild(); cacheMoney(); closeSheet(); renderMoney();
  toast(`${inc.length} new${all.length > inc.length ? ` · ${all.length - inc.length} already here` : ''}`);
}
const csvInput = el('input', { type: 'file', accept: '.csv,text/csv,text/comma-separated-values', hidden: true, onchange: e => { if (e.target.files[0]) addCSV(e.target.files[0]); e.target.value = ''; } });
document.body.append(csvInput);

/* ---------- On Today ---------- */
// [amount, words], or null when there's nothing useful to say. Old data says so instead of guessing.
function moneyGlance() {
  if (!M.loaded || !M.model.months.length) return null;
  const ms = M.model.months, i = ms.length - 1, age = E.span(M.model.last, dayKey(today()));
  if (age >= STALE) return ['', `Money · ${age} days old`];
  const p = plan(ms, i);
  if (p.days <= 0) return ['', 'Got paid?'];
  if (p.left < 0) return [eur(-p.left), 'over budget'];
  return [eur(p.left / p.days), 'a day'];
}
function openMoneyMonth() { mTab = 'month'; mSel = M.model.months.at(-1).id; slice = null; show('money'); moneyEl.scrollTop = 0; }

/* ---------- Month ---------- */
const sumOf = (m, cs, b) => cs.reduce((s, c) => s + (!b || (E.CATS[c] && E.CATS[c].b === b) ? m.cats[c] || 0 : 0), 0);
function plan(ms, i) {
  const m = ms[i], due = m.partial ? E.billsDue(M.model, m) : [], bills = due.reduce((s, x) => s + x.v, 0), save = m.income * goal();
  const pay = m.partial ? E.payday(m, M.ov) : null;
  return { due, bills, save, left: m.income - save - m.spent - bills, days: pay ? E.span(dayKey(today()), pay) : 0 };
}
function slices(m, p) {
  return [['Needs', m.needs, '--needs'], ['Wants', m.wants, '--wants'], ['Bills due', p.bills, '--mut'],
    ['Savings', Math.max(0, Math.min(p.save, m.income - m.spent - p.bills)), '--kept'], [m.partial ? 'Left' : 'Unspent', p.left, '--left']].filter(x => x[1] >= 1);
}
function donut(m, p) {
  const seg = slices(m, p), tot = seg.reduce((s, x) => s + x[1], 0) || 1, R = 84, gap = 0.022;
  if (!seg.some(x => x[0] === slice)) slice = null;
  let at = 0;
  const arcs = seg.map(([n, v, c]) => {
    const f = v / tot, a = at * 2 * Math.PI - Math.PI / 2, b = (at + f) * 2 * Math.PI - Math.PI / 2, g = Math.min(gap, (b - a) / 3);
    at += f;
    const P = x => `${(110 + R * Math.cos(x)).toFixed(2)} ${(110 + R * Math.sin(x)).toFixed(2)}`;
    return `<path data-n="${n}" role="button" tabindex="0" aria-label="${n} ${eur(v)}" d="M${P(a + g)}A${R} ${R} 0 ${b - a - 2 * g > Math.PI ? 1 : 0} 1 ${P(b - g)}" stroke="var(${c})" class="${slice === n ? 'on' : slice ? 'off' : ''}"/>`;
  }).join('');
  const hit = seg.find(x => x[0] === slice);
  const mid = hit ? [eur(hit[1]), `${hit[0]} · ${pct(hit[1] / (m.income || 1))}`, '']
    : [eur(Math.abs(p.left)), p.left < 0 ? 'over budget' : m.partial ? 'left to spend' : 'unspent',
      m.partial && p.days > 0 ? (p.left > 0 ? `${eur(p.left / p.days)} a day · ` : '') + `${p.days} day${p.days > 1 ? 's' : ''}` : ''];
  const box = el('div', { class: 'donut' }, el('div', { html: `<svg viewBox="0 0 220 220">${arcs}</svg>` }),
    el('div', { class: 'donut-mid' }, el('strong', { class: !hit && p.left < 0 ? 'neg' : '' }, mid[0]), el('span', null, mid[1]), mid[2] && el('small', null, mid[2])));
  const pick = e => { const n = e.target.dataset.n; if (!n) return; haptic(); slice = slice === n ? null : n; renderMoney(); };
  box.addEventListener('click', pick);
  box.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } });
  return box;
}
const payRow = t => el('button', { class: 'pay', onclick: () => openPayment(t) },
  el('span', null, t.m, el('small', null, E.fmtDay(t.d))), el('b', { class: t.a > 0 ? 'pos' : '' }, eur2(t.a)));
function payList(rows, key) {
  const n = open.has(key + ':all') ? rows.length : 5;
  return [rows.slice(0, n).map(payRow), rows.length > n && el('button', { class: 'chip', onclick: () => { open.add(key + ':all'); renderMoney(); } }, `+ ${rows.length - n} more`)];
}
function claimLine(m, c) {
  if (!E.CLAIM[c]) return null;
  const k = E.claimable(m.rows.filter(t => t.c === c), E.CLAIM[c]);
  return k.days > 0 && el('p', { class: 'mut claim' }, `${k.days} ${k.days === 1 ? 'day' : 'days'} · claim up to €${k.sum.toFixed(2)}`);
}
function whereItWent(m, base) {
  const only = { Needs: 'needs', Wants: 'wants' }[slice];
  const inGroups = new Set(Object.values(E.GROUPS).flat());
  const extra = Object.keys(E.CATS).filter(c => !inGroups.has(c));
  const gs = [...Object.entries(E.GROUPS), ...(extra.length ? [['More', extra]] : [])]
    .map(([n, cs]) => [n, cs, sumOf(m, cs, only)]).filter(x => Math.abs(x[2]) >= 1).sort((a, b) => b[2] - a[2]);
  const usual = cs => E.median(base.map(x => sumOf(x, cs, only)));
  const top = Math.max(1, ...gs.map(([, cs, v]) => Math.max(v, usual(cs))));
  const line = (name, cs, v, max, key, sub) => {
    const u = base.length > 1 ? usual(cs) : 0;
    const col = only || (sumOf(m, cs, 'wants') > sumOf(m, cs, 'needs') ? 'wants' : 'needs');
    return el('button', { class: 'cat' + (sub ? ' sub' : ''), 'aria-expanded': String(open.has(key)), onclick: () => { haptic(); open.has(key) ? open.delete(key) : open.add(key); renderMoney(); } },
      el('span', { class: 'cat-top' }, el('span', null, name), el('b', null, eur(v))),
      el('span', { class: 'bar' }, el('i', { style: `width:${Math.max(0, v / max * 100)}%;background:var(--${col})` }), u >= 1 && el('u', { style: `left:${Math.min(100, u / max * 100)}%`, title: 'Usual ' + eur(u) })));
  };
  const pays = (cs, key) => payList(m.rows.filter(t => cs.includes(t.c) && (!only || E.CATS[t.c].b === only)).sort((a, b) => a.a - b.a), key);
  return gs.map(([name, cs, v]) => {
    const key = 'g:' + name, out = [line(name, cs, v, top, key)];
    if (open.has(key)) {
      const live = cs.filter(c => Math.abs(sumOf(m, [c], only)) >= 1).sort((a, b) => m.cats[b] - m.cats[a]);
      const max = Math.max(1, ...live.map(c => m.cats[c]));
      out.push(el('div', { class: 'inside' }, live.length === 1 ? [claimLine(m, live[0]), pays(live, key)] : live.map(c => [line(catLabel(c), [c], m.cats[c], max, 'c:' + c, true), open.has('c:' + c) && el('div', { class: 'inside' }, pays([c], 'c:' + c))])));
    }
    return out;
  });
}
// Money that only passes through, like a sublet: this month, and where it stands overall.
function sideCards(m) {
  return E.SIDE.map(c => {
    const all = M.model.tx.filter(t => t.c === c), key = 's:' + c, rows = m.rows.filter(t => t.c === c).reverse();
    if (!all.length) return null;
    const sum = l => Math.round(l.reduce((s, t) => s + t.a, 0)), money = v => el('b', { class: v < 0 ? 'neg' : '' }, (v > 0 ? '+' : '') + eur(v));
    return el('div', { class: 'card' }, el('button', { class: 'cat', 'aria-expanded': String(open.has(key)), onclick: () => { haptic(); open.has(key) ? open.delete(key) : open.add(key); renderMoney(); } },
      el('span', { class: 'cat-top' }, el('span', null, c), money(sum(rows))),
      el('span', { class: 'cat-top sub' }, el('span', { class: 'mut' }, `Since ${E.fmtDay(all[0].d)} ${all[0].d.slice(0, 4)}`), money(sum(all)))),
      open.has(key) && el('div', { class: 'inside' }, payList(rows, key)));
  });
}
// Twelve columns; tap one to open that month.
function columns(ms, draw, hi, lo) {
  const W = 340, H = 150, bw = W / ms.length, y = v => 6 + (hi - v) / (hi - lo || 1) * (H - 28);
  const box = el('div', { class: 'cols', html: `<svg viewBox="0 0 ${W} ${H}">` + ms.map((m, i) => {
    const x = bw * i + bw * 0.19, w = bw * 0.62;
    return `<g data-id="${m.id}" role="button" tabindex="0" aria-label="${m.long}" class="${m.id === mSel ? 'on' : ''}"><rect x="${bw * i}" y="0" width="${bw}" height="${H}" fill="transparent"/>${draw(m, x, w, y)}<text x="${bw * (i + 0.5)}" y="${H - 4}">${m.short[0]}</text></g>`;
  }).join('') + '</svg>' });
  const pick = e => { const g = e.target.closest('g'); if (!g) return; haptic(); mSel = g.dataset.id; slice = null; renderMoney(); moneyEl.scrollTo({ top: 0, behavior: 'smooth' }); };
  box.addEventListener('click', pick);
  box.addEventListener('keydown', e => { if (e.key === 'Enter') pick(e); });
  return box;
}
const bar = (x, w, a, b, fill) => `<rect x="${x}" y="${Math.min(a, b)}" width="${w}" height="${Math.max(1, Math.abs(b - a))}" rx="3" fill="var(${fill})"/>`;
const mark = (x, w, y) => `<path d="M${x - 1} ${y}h${w + 2}" stroke="var(--ink)" stroke-width="2" stroke-linecap="round"/>`;

function stepper(ms, i) {
  const go = by => { haptic(); mSel = ms[i + by].id; slice = null; renderMoney(); };
  return el('div', { class: 'stepper' },
    el('button', { class: 'round', 'aria-label': 'Previous month', disabled: !i, html: ICON.left, onclick: () => go(-1) }),
    el('b', null, ms[i].long, el('small', null, `${E.fmtDay(ms[i].start)} – ${ms[i].partial ? 'payday' : E.fmtDay(ms[i].end)}`)),
    el('button', { class: 'round', 'aria-label': 'Next month', disabled: i === ms.length - 1, html: ICON.right, onclick: () => go(1) }));
}
// Salary to salary, or the last 30 days next to the usual month.
function drawMonth(ms, recent) {
  const i = ms.findIndex(m => m.id === mSel), m = recent ? E.recent(M.model) : ms[i], p = recent ? plan([m], 0) : plan(ms, i);
  const base = recent ? ms.filter(x => !x.partial).slice(-6) : ms.slice(Math.max(0, i - 6), i);
  const show = ms.slice(-12), hi = Math.max(...show.map(x => Math.max(x.income, x.spent)));
  const age = E.span(M.model.last, dayKey(today()));
  const n = toSort().length, old = age >= STALE || ms.at(-1).pending && (recent || m.pending), paid = m.partial && !m.pending && p.days <= 5;
  return [
    recent ? el('div', { class: 'stepper only' }, el('b', null, `${E.fmtDay(m.start)} – ${E.fmtDay(m.end)}`)) : stepper(ms, i),
    el('div', { class: 'card' }, donut(m, p),
      slice === 'Bills due' ? el('div', { class: 'inside' }, p.due.map(x => el('button', { class: 'pay', onclick: () => openPayment(x.t) }, el('span', null, x.m), el('b', null, eur(x.v)))))
        : el('div', { class: 'stats' }, [['Earned', m.income], ['Spent', m.spent], ['Kept', m.kept]].map(([a, b]) => el('div', null, el('span', null, a), el('b', { class: b < 0 ? 'neg' : '' }, eur(b)))))),
    (old || paid || n > 0) && el('div', { class: 'nudges' },
      paid && el('button', { class: 'pill', onclick: openPaid }, 'Got paid?'),
      old && el('button', { class: 'pill', onclick: () => csvInput.click() }, age >= STALE ? `Add CSV · ${age} days old` : 'Add CSV'),
      n > 0 && el('button', { class: 'pill', onclick: openSort }, 'To sort', el('b', null, n))),
    m.spent !== 0 && el('div', { class: 'card' }, whereItWent(m, base)),
    sideCards(m),
    !recent && el('div', { class: 'card' }, columns(show, (x, X0, w, y) => bar(X0, w, y(0), y(x.needs), '--needs') + bar(X0, w, y(x.needs) - 1.5, y(x.spent), '--wants') + mark(X0, w, y(x.income)), hi, 0),
      el('p', { class: 'legend' }, el('i', { style: 'background:var(--needs)' }), 'Needs', el('i', { style: 'background:var(--wants)' }), 'Wants', el('i', { class: 'dash' }), 'Earned')),
  ];
}

/* ---------- Savings ---------- */
const twoCol = xs => el('div', { class: 'stats two' }, xs.map(([a, b]) => el('div', null, el('span', null, a), el('b', { class: b < 0 ? 'neg' : '' }, eur(b)))));
function drawSavings(ms) {
  const i = ms.findIndex(m => m.id === mSel), m = ms[i], want = m.income * goal();
  const show = ms.slice(-12), full = show.filter(m => !m.partial), total = full.reduce((s, m) => s + m.kept, 0);
  const pots = {};
  ms.forEach(m => Object.entries(m.pots).forEach(([k, v]) => (pots[k] = (pots[k] || 0) + v)));
  const list = Object.entries(pots).filter(x => Math.abs(x[1]) >= 1).sort((a, b) => b[1] - a[1]), max = Math.max(1, ...list.map(x => x[1]));
  const hi = Math.max(...show.map(m => Math.max(m.kept, m.income * goal()))), lo = Math.min(0, ...show.map(m => m.kept));
  return [
    stepper(ms, i),
    el('div', { class: 'card' }, el('div', { class: 'big' }, el('strong', { class: m.kept < 0 ? 'neg' : '' }, eur(m.kept)), el('span', null, m.partial ? 'kept so far' : 'kept'),
      el('div', { class: 'bar thick' }, el('i', { style: `width:${Math.max(0, Math.min(100, m.kept / (want || 1) * 80))}%;background:var(--kept)` }), el('u', { style: 'left:80%' })),
      el('small', null, `${pct(m.kept / (m.income || 1))} · goal ${eur(want)}`)),
      twoCol([['Moved to savings', m.moved], ['Not moved', Math.round(m.kept) - Math.round(m.moved)]])),
    el('div', { class: 'card' }, columns(show, (m, x, w, y) => bar(x, w, y(0), y(m.kept), m.kept < 0 ? '--bad' : '--kept') + mark(x, w, y(m.income * goal())), hi, lo),
      el('p', { class: 'legend' }, el('i', { style: 'background:var(--kept)' }), 'Kept', el('i', { class: 'dash' }), 'Goal')),
    full.length > 0 && el('div', { class: 'card' }, twoCol([['Average month', total / full.length], [`Last ${full.length} months`, total]])),
    list.length > 0 && el('div', { class: 'card' }, el('h2', null, `Moved since ${ms[0].short} ${ms[0].id.slice(0, 4)}`), list.map(([k, v]) => el('div', { class: 'cat' }, el('span', { class: 'cat-top' }, el('span', null, k), el('b', null, eur(v))), el('span', { class: 'bar' }, el('i', { style: `width:${Math.max(0, v / max * 100)}%;background:var(--kept)` }))))),
  ];
}

/* ---------- Sheets ---------- */
function catChips(cur, pick) {
  const chip = c => el('button', { class: 'chip', 'aria-pressed': String(c === cur), onclick: () => { haptic(); pick(c); } }, el('i', { style: 'background:' + colour(c) }), catLabel(c));
  const used = {}; // most used first, "Other" last
  M.model.tx.forEach(t => (used[t.c] = (used[t.c] || 0) + 1));
  const cats = Object.keys(E.CATS).sort((a, b) => (a === 'Other') - (b === 'Other') || (used[b] || 0) - (used[a] || 0));
  return el('div', { class: 'chips' }, cats.map(chip), E.SIDE.map(chip), Object.keys(OUTSIDE).map(chip));
}
const dayOf = d => E.fmtDay(d) + (d.slice(0, 4) === dayKey(today()).slice(0, 4) ? '' : ' ' + d.slice(0, 4));
// Enough to find it at the bank: the day, the name as the bank writes it, and what we know about it.
const about = t => [el('small', null, [dayOf(t.d), t.p.toLowerCase() !== t.m.toLowerCase() && t.p, t.r && t.r.slice(0, 80)].filter(Boolean).join(' · ')), E.WHY[t.k] && el('small', null, E.WHY[t.k])];
const asksFor = m => { const a = (M.ov.ask || {})[m]; return a === undefined ? !!(M.ov.soft || {})[m] : !!a; };
function openPayment(t) {
  const same = M.model.tx.filter(x => x.m === t.m).length;
  let all = false;
  const k = E.billKey(t), isBill = () => M.model.tx.some(x => x.k === t.k && x.bill);
  openSheet(t.m, () => [
    el('div', { class: 'big' }, el('strong', { class: t.a > 0 ? 'pos' : '' }, eur2(t.a)), about(t)),
    same > 1 && segmented([[false, 'This one'], [true, `All ${same}`]], all, v => { all = v; sheetRefresh(); }),
    catChips(t.c, c => { closeSheet(); tag(t, c, all); }),
    t.a < 0 && (E.CATS[t.c] || E.SIDE.includes(t.c)) && el('div', { class: 'card rows' }, el('div', { class: 'line' }, 'Regular bill', segmented([[false, 'No'], [true, 'Yes']], isBill(), on => {
      const o = structuredClone(M.ov); (o.bill = o.bill || {})[k] = on && +t.d.slice(8); saveOv(o); sheetRefresh();
    }))),
  ]);
}
// Only what's recent and worth a decision; the rest comes after, if you want it.
const toSort = () => {
  const from = M.model.last && E.addDays(M.model.last, -35);
  return E.unsure(M.model.tx).filter(g => small || ((g.each || g.amt >= 30) && g.rows.some(t => t.d >= from)));
};
function openSort() {
  openSheet('What was it?', () => {
    const gs = toSort();
    let g = gs.find(x => !skipped.has(x.id));
    if (!g && gs.length) { skipped.clear(); g = gs[0]; }
    if (!g) {
      const rest = E.unsure(M.model.tx).length;
      return [el('div', { class: 'big' }, el('strong', null, '✓'), el('span', null, 'All sorted')), !small && rest > 0 && el('button', { class: 'btn wide', onclick: () => { small = true; sheetRefresh(); } }, `Sort ${rest} older ones`)];
    }
    const net = g.rows.reduce((s, t) => s + t.a, 0), t = g.rows[g.rows.length - 1], guess = g.guess !== 'Other' && g.guess;
    const others = M.model.tx.filter(x => x.m === g.m).length;
    const set = c => { const o = structuredClone(M.ov); if (g.each) (o.txn = o.txn || {})[g.id] = c; else (o.soft = o.soft || {})[g.m] = c; saveOv(o, `${g.m} → ${catLabel(c)}`); sheetRefresh(); };
    return [
      el('div', { class: 'big' }, el('h3', null, g.m), el('strong', { class: net > 0 ? 'pos' : '' }, eur2(net)), g.rows.length > 1 ? el('small', null, `${g.rows.length} payments, last ${dayOf(t.d)}`) : about(t)),
      el('div', { class: 'pair' }, el('button', { class: 'btn', onclick: () => { skipped.add(g.id); sheetRefresh(); } }, 'Skip'), guess && el('button', { class: 'btn pri', onclick: () => set(guess) }, guess)),
      others > 1 && el('button', { class: 'btn wide', onclick: () => openPlace(g.m) }, g.rows.length > 1 ? 'One by one' : `See all ${others}`),
      catChips(null, set),
    ];
  });
}
// Every shop and person, latest first, with its category.
let look = '';
function openPlaces() {
  const list = el('div', { class: 'card rows' });
  const fill = () => {
    const by = new Map();
    for (const t of M.model.tx) if (t.c !== 'Salary') { const p = by.get(t.m) || { m: t.m, n: 0 }; p.n++; p.t = t; by.delete(t.m); by.set(t.m, p); }
    const q = look.trim().toLowerCase(), hits = [...by.values()].reverse().filter(p => (p.m + ' ' + catLabel(p.t.c)).toLowerCase().includes(q));
    list.replaceChildren(...hits.slice(0, 40).map(p => el('button', { class: 'line', onclick: () => openPlace(p.m) }, el('span', null, p.m), el('span', { class: 'mut' }, el('i', { class: 'spot', style: 'background:' + colour(p.t.c) }), catLabel(p.t.c)))));
    list.hidden = !hits.length;
  };
  openSheet('Shops', () => { fill(); return [el('input', { class: 'field', type: 'search', placeholder: 'Search', 'aria-label': 'Search', autocomplete: 'off', value: look, oninput: e => { look = e.target.value; fill(); } }), list]; });
}
// Pick a category for the whole shop, or tap some payments first and pick one for just those.
function openPlace(m) {
  const picked = new Set();
  let n = 6;
  openSheet(m, () => {
    const pays = M.model.tx.filter(t => t.m === m).reverse(), own = M.ov.txn || {}, some = picked.size > 0;
    const usual = pays.find(t => !own[t.k]) || pays[0], cur = some ? null : usual.c;
    const set = c => {
      const o = structuredClone(M.ov);
      if (some) { o.txn = o.txn || {}; picked.forEach(k => (o.txn[k] = c)); }
      else (o.merchant = o.merchant || {})[m] = c; // payments you set one by one stay as they are
      const msg = `${some ? picked.size : m} → ${catLabel(c)}`;
      picked.clear(); saveOv(o, msg);
      if (pays.length > 1) sheetRefresh(); else openPlaces();
    };
    return [
      pays.length > 1 && el('div', { class: 'card rows' }, pays.slice(0, n).map(t => el('button', { class: 'line pick', 'aria-pressed': String(picked.has(t.k)), onclick: () => { haptic(); if (!picked.delete(t.k)) picked.add(t.k); sheetRefresh(); } },
        el('span', { class: 'check', html: ICON.check }), el('span', { class: 'when' }, `${E.fmtDay(t.d)} ${t.d.slice(0, 4)}`, el('small', null, el('i', { class: 'spot', style: 'background:' + colour(t.c) }), catLabel(t.c))), el('b', null, eur2(t.a))))),
      pays.length > n && el('button', { class: 'btn wide', onclick: () => { n += 50; sheetRefresh(); } }, `+ ${pays.length - n} more`),
      el('h2', { class: 'label' }, some ? `${picked.size} picked` : pays.length > 1 ? 'Usually' : dayOf(pays[0].d)),
      catChips(cur, set),
      !some && el('div', { class: 'card rows' }, el('div', { class: 'line' }, 'Ask each time', segmented([[false, 'No'], [true, 'Yes']], asksFor(m), on => {
        const o = structuredClone(M.ov); (o.ask = o.ask || {})[m] = on && M.model.last; saveOv(o); sheetRefresh();
      }))),
    ];
  });
}
// The bank file comes later; this closes the month on the day the money came in.
function openPaid() {
  const now = dayKey(today()), sal = M.model.tx.filter(t => t.c === 'Salary' && !t.pending).at(-1), was = M.ov.paid && M.ov.paid.d > sal.d ? M.ov.paid : null;
  const due = E.payday(M.model.months.at(-1), {}), first = E.addDays(sal.d, 8);
  const day = el('input', { type: 'date', min: first, max: now, value: was ? was.d : due < now ? due : now });
  const sum = el('input', { type: 'number', inputmode: 'decimal', min: 1, step: 'any', value: was ? was.a : sal.a });
  openSheet('Got paid', () => [
    el('div', { class: 'card rows' }, el('label', { class: 'line' }, 'Day', day), el('label', { class: 'line' }, 'Amount', sum)),
    el('button', { class: 'btn pri wide', onclick: () => {
      if (!(day.value >= first && day.value <= now)) { toast('Check the day'); return; }
      if (!(+sum.value > 0)) { toast('Check the amount'); return; }
      const o = { ...M.ov, paid: { d: day.value, a: Math.round(+sum.value * 100) / 100 } };
      delete o.payday; // it was for the month that just ended
      closeSheet(); mSel = null; slice = null; saveOv(o, 'New month');
    } }, 'Start new month'),
  ]);
}
function openMoneySettings() {
  openSheet('Money', () => {
    const last = M.model.months.at(-1), step = by => { const o = { ...M.ov, goal: Math.min(0.5, Math.max(0.05, Math.round(goal() * 100 + by) / 100)) }; saveOv(o); sheetRefresh(); };
    return [
      el('button', { class: 'btn pri wide', onclick: () => csvInput.click() }, 'Add N26 CSV'),
      el('p', { class: 'hint' }, `Up to ${E.fmtDay(M.model.last)}`),
      el('div', { class: 'card rows' },
        el('button', { class: 'line', onclick: () => { look = ''; openPlaces(); } }, 'Shops and categories', el('span', { class: 'mut', html: ICON.right })),
        last && el('button', { class: 'line', onclick: openPaid }, 'Got paid', el('span', { class: 'mut' }, E.fmtDay(last.start))),
        el('div', { class: 'line' }, 'Savings goal', el('div', { class: 'num' }, el('button', { 'aria-label': 'Lower', onclick: () => step(-5) }, '−'), el('b', null, pct(goal())), el('button', { 'aria-label': 'Higher', onclick: () => step(5) }, '+'))),
        last && el('label', { class: 'line' }, 'Next payday', el('input', { type: 'date', value: E.payday(last, M.ov), onchange: e => { const o = { ...M.ov }; if (e.target.value) o.payday = e.target.value; else delete o.payday; saveOv(o); sheetRefresh(); } }))),
      el('h2', { class: 'label' }, 'Need or want'),
      el('div', { class: 'card rows' }, Object.keys(E.CATS).filter(c => c !== 'Other').map(c => el('div', { class: 'line' }, c, segmented([['needs', 'Need'], ['wants', 'Want']], E.CATS[c].b, b => {
        const o = structuredClone(M.ov); (o.bucket = o.bucket || {})[c] = b; saveOv(o); sheetRefresh();
      })))),
    ];
  });
}

function renderMoney() {
  const top = moneyEl.scrollTop;
  const head = el('header', { class: 'page-head' }, el('h1', null, 'Money'), M.loaded && el('button', { class: 'round', 'aria-label': 'Money settings', onclick: openMoneySettings, html: svg('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>') }));
  const ms = M.loaded ? M.model.months : [];
  moneyEl.replaceChildren(el('div', { class: 'inner' }, head,
    ms.length ? [segmented([['month', 'Month'], ['recent', '30 days'], ['savings', 'Savings']], mTab, v => { mTab = v; slice = null; renderMoney(); moneyEl.scrollTop = 0; }), mTab === 'savings' ? drawSavings(ms) : drawMonth(ms, mTab === 'recent')]
      : el('p', { class: 'hint' }, M.tried ? "Can't load your payments right now" : 'Loading…')));
  moneyEl.scrollTop = top;
}
views.money = { render: renderMoney };
