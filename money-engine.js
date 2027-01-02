// Money engine: reads N26 CSV exports, sorts payments into categories and
// builds pay-cycle months. The rules themselves (names, categories, one-offs)
// are personal, so they live in the private `money` table, never in this repo.
(function (root) {
  'use strict';

  let CFG = null, BASE = {}, CATS = {}, RULES = [], INTO = {};
  const re = s => (s ? new RegExp(s, 'i') : null);

  // Named extra checks a rule can ask for.
  const EXTRA = {
    person: t => /Transfer|MoneyBeam/.test(t.type) &&
      !/gmbh|\bag\b|\bse\b|\bsa\b|s\.a\.|ltd|inc|e\.?\s?v\b|bank|kasse|amt|ohg|kg\b|b\.v\.|\d/i.test(t.p) &&
      t.p.trim().split(/\s+/).length >= 2,
    salary: t => t.a > 1000,
    credit: t => t.a > 0 && /Credit Transfer/.test(t.type),
    in: t => t.a > 0,
    out: t => t.a < 0,
    foreign: t => !!t.cur && t.cur !== 'EUR',
  };

  // cfg: { cats, rules: [{c, p, r, x, weak}], fix, potClosed, names: [[re, name]], pots: [{p, r, bank, pot}], groups, payday,
  //        bills: { 'Name|Category': usual day, or false }, why: { payment: note }, simple: { cats, into: { 'Coffee': 'Eat out' }, side: ['Sublet'], claim: { Lunch: 7.5 } } }
  // A rule can also ask for weekdays only (`wd`) and an amount spent (`min`, `max`).
  // `simple` is a shorter list on top: the rules keep their fine names, people see the short ones.
  // `side` is money that only passes through: neither earned nor spent, just a balance.
  function configure(cfg) {
    CFG = cfg;
    BASE = cfg.simple ? cfg.simple.cats : cfg.cats;
    INTO = cfg.simple ? cfg.simple.into : {};
    api.SIDE = (cfg.simple && cfg.simple.side) || [];
    api.CLAIM = (cfg.simple && cfg.simple.claim) || {};
    api.WHY = cfg.why || {};
    CATS = {};
    for (const k in BASE) CATS[k] = { ...BASE[k] };
    api.GROUPS = cfg.simple ? Object.fromEntries(Object.keys(BASE).map(k => [k, [k]])) : cfg.groups;
    RULES = cfg.rules.map(r => ({ c: r.c, p: re(r.p), r: re(r.r), x: r.x ? EXTRA[r.x] : null, weak: !!r.weak, wd: r.wd, min: r.min, max: r.max }));
    cfg._names = (cfg.names || []).map(([p, n]) => [re(p), n]);
    cfg._pots = (cfg.pots || []).map(p => ({ p: re(p.p), r: re(p.r), bank: p.bank, pot: p.pot }));
    cfg._closed = new Set(cfg.potClosed || []);
    api.CATS = CATS;
  }

  const txKey = t => t.d + '|' + t.p + '|' + t.a;

  // Order: single-payment tags, your rules, your merchant tags, one-offs, built-in rules, tags given to a guess.
  const weekday = d => new Date(d + 'T12:00:00Z').getUTCDay() % 6 !== 0;
  // What work pays back, once a day and up to a limit.
  function claimable(rows, cap) {
    const days = {};
    rows.forEach(t => { days[t.d] = (days[t.d] || 0) - t.a; });
    const l = Object.values(days).filter(v => v > 0);
    return { days: l.length, sum: l.reduce((s, v) => s + Math.min(v, cap), 0) };
  }
  function classify(t, o) {
    const hit = sort(t, o);
    // Names you want to look at each time: the category is only a guess until you've said so.
    const from = o.ask && o.ask[normName(t.p)], each = !!from && t.d > from && hit.by !== 'one-off' && !(o.txn && o.txn[txKey(t)]);
    return { ...hit, ...(each && { weak: true, each }), fine: hit.c, c: INTO[hit.c] || hit.c };
  }
  function sort(t, o) {
    const k = txKey(t), name = normName(t.p);
    if (o.txn && o.txn[k]) return { c: o.txn[k], by: 'you' };
    if (o.rules) {
      for (const id of Object.keys(o.rules).sort()) {
        const r = o.rules[id];
        if (r && r.text && (t.p + ' ' + (t.r || '')).toLowerCase().includes(r.text.toLowerCase())) return { c: r.cat, by: 'you' };
      }
    }
    if (o.merchant && o.merchant[name]) return { c: o.merchant[name], by: 'you' };
    if (CFG.fix && CFG.fix[k]) return { c: CFG.fix[k], by: 'one-off' };
    const r = RULES.find(r => (!r.p || r.p.test(t.p)) && (!r.r || r.r.test(t.r || '')) && (!r.x || r.x(t)) && (!r.wd || weekday(t.d)) && (r.min == null || -t.a >= r.min) && (r.max == null || -t.a <= r.max));
    const hit = r ? { c: r.c, by: 'rule', weak: r.weak } : { c: t.a > 0 ? 'Friends & family' : 'Other', by: 'rule', weak: true };
    if (hit.weak && o.soft && o.soft[name]) return { c: o.soft[name], by: 'you' };
    return hit;
  }

  // Display name: strip order ids and store numbers so repeats group together.
  function normName(p) {
    let s = (p || '').trim();
    if (/^bolt\.eu/i.test(s)) return 'Bolt';
    if (/^lime\b/i.test(s)) return 'Lime';
    if (/^(uber|ubr\*)/i.test(s)) return 'Uber';
    if (/^(amzn|amazon)/i.test(s)) return /prim/i.test(s) ? 'Amazon Prime' : 'Amazon';
    if (/finanzamt/i.test(s)) return 'Finanzamt';
    if (/^icc\d|^\d{5,}$|atm|cash machine|sparkasse|commerzbank|^spk\b|ing-diba/i.test(s)) return 'Cash machine';
    if (/^paypal[ _]\*/i.test(s)) s = s.replace(/^paypal[ _]\*\s*/i, '').replace(/\s+[\w-]*\d[\w-]*$/, '');
    s = s.replace(/^(ls |lsp\*ls |lsp\*|sumup\s+\*|sq \*|zettle_\*|ccv\*|sp |fs \*|wl\*|mgp\*|tm \*|nya\*|bck\*)/i, '');
    s = s.replace(/\s+(\d{2,}.*|kst \d+.*|gmbh.*|ohg.*)$/i, '').replace(/[*]+.*$/, '').trim();
    for (const [r, n] of CFG._names) if (r.test(s)) return n;
    return s.length ? s.charAt(0).toUpperCase() + s.slice(1) : p;
  }

  // ---------- CSV ----------
  function parseCSV(text) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
      } else if (c === '"') q = true;
      else if (c === ',' || c === ';') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else f += c;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows;
  }

  // N26 exports (English, German, French) share a column order; match by header when possible.
  function readN26(text) {
    const rows = parseCSV(text.replace(/^\uFEFF/, ''));
    if (!rows.length) throw new Error('That file is empty');
    const h = rows[0].map(x => x.toLowerCase());
    const find = (r, d) => { const i = h.findIndex(x => r.test(x)); return i >= 0 ? i : d; };
    const ix = {
      d: find(/^booking date|^buchungsdatum|date de r[ée]servation|^date$|^datum$/, 0),
      p: find(/partner name|zahlungsbeteiligten|empf[aä]nger|nom du partenaire|^payee/, 2),
      iban: find(/partner iban|iban des|iban du|^iban/, 3),
      type: find(/^type|transaktionstyp|buchungstext|^typ/, 4),
      r: find(/payment reference|verwendungszweck|r[ée]f[ée]rence/, 5),
      acc: find(/account name|kontoname|nom du compte/, 6),
      a: find(/amount \(eur\)|betrag \(eur\)|montant \(eur\)|^amount|^betrag/, 7),
      cur: find(/original currency|originalw[aä]hrung|devise/, 9),
    };
    if (!/date|datum/.test(h[ix.d] || '') || !/amount|betrag|montant/.test(h[ix.a] || '')) throw new Error("That isn't an N26 CSV");
    const out = [];
    for (const r of rows.slice(1)) {
      if (!r[ix.d]) continue;
      const a = parseFloat(String(r[ix.a]).replace(/\s/g, '').replace(/,(\d{1,2})$/, '.$1'));
      if (!isFinite(a)) continue;
      out.push({ d: r[ix.d].slice(0, 10), p: (r[ix.p] || '').trim(), iban: (r[ix.iban] || '').replace(/\s/g, ''), type: r[ix.type] || '', r: (r[ix.r] || '').trim(), acc: (r[ix.acc] || '').trim(), a: Math.round(a * 100) / 100, cur: (r[ix.cur] || '').trim() });
    }
    // Main account only: rows from Spaces mirror internal moves.
    const n = {}; out.forEach(t => (n[t.acc] = (n[t.acc] || 0) + 1));
    const accs = Object.keys(n);
    const main = accs.find(x => x === 'Compte courant') || accs.find(x => /main|haupt|courant|girokonto/i.test(x)) || accs.sort((x, y) => n[y] - n[x])[0];
    return out.filter(t => t.acc === main).map(({ acc, ...t }) => t);
  }

  // Rows in `incoming` that `existing` doesn't have, counting real repeats.
  function missing(existing, incoming) {
    const key = t => t.d + '|' + t.p + '|' + t.a + '|' + t.r;
    const have = new Map(), seen = new Map();
    existing.forEach(t => have.set(key(t), (have.get(key(t)) || 0) + 1));
    return incoming.filter(t => {
      const k = key(t), n = (seen.get(k) || 0) + 1;
      seen.set(k, n);
      return n > (have.get(k) || 0);
    });
  }
  // What an export adds (overlapping ones are fine). An export is complete for its days: if a payment we hold isn't
  // in it and a new one has the same amount, on the same day or from the same name within 3 days, the bank rewrote it.
  function fresh(existing, incoming) {
    const add = missing(existing, incoming);
    if (!add.length) return add;
    const days = incoming.map(t => t.d).sort();
    const gone = missing(incoming, existing.filter(t => t.d >= days[0] && t.d <= days[days.length - 1]));
    const same = (x, y) => (x.iban && x.iban === y.iban) || normName(x.p) === normName(y.p);
    for (const ok of [(x, y) => x.d === y.d && same(x, y), (x, y) => x.d === y.d, (x, y) => Math.abs(span(x.d, y.d)) <= 3 && same(x, y)]) {
      for (let i = add.length - 1; i >= 0; i--) {
        const j = gone.findIndex(x => x.a === add[i].a && ok(x, add[i]));
        if (j >= 0) { gone.splice(j, 1); add.splice(i, 1); }
      }
    }
    return add;
  }

  // ---------- Months (salary to salary) ----------
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dt = s => new Date(s + 'T12:00:00Z');
  const addDays = (s, n) => { const d = dt(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const span = (a, b) => Math.round((dt(b) - dt(a)) / 864e5);
  const fmtDay = s => dt(s).getUTCDate() + ' ' + MON[dt(s).getUTCMonth()];

  function potOf(t) {
    if (CFG._closed.has(txKey(t))) return null;
    const bank = (t.iban || '').slice(4, 12);
    const hit = CFG._pots.find(p => (p.p && p.p.test(t.p)) || (p.r && p.r.test(t.r || '')) || (p.bank && p.bank === bank));
    return hit ? hit.pot : 'Other savings';
  }

  function totals(rows) {
    const cats = {}; for (const k in CATS) cats[k] = 0;
    let income = 0, moved = 0, needs = 0, wants = 0;
    const pots = {}, side = {};
    for (const t of rows) {
      if (t.c === 'Salary' || t.c === 'Other income') income += t.a;
      else if (t.c === 'To savings') { const p = potOf(t); if (p) { pots[p] = (pots[p] || 0) - t.a; moved -= t.a; } }
      else if (CATS[t.c]) cats[t.c] -= t.a;
      else if (api.SIDE.includes(t.c)) side[t.c] = (side[t.c] || 0) + t.a;
    }
    for (const k in cats) if (CATS[k].b === 'needs') needs += cats[k]; else wants += cats[k];
    return { cats, income, needs, wants, moved, pots, side, spent: needs + wants, kept: income - needs - wants };
  }

  function build(rows, o) {
    const tx = rows.map(t => ({ ...t, ...classify(t, o), m: normName(t.p), k: txKey(t) }));
    for (const k in CATS) CATS[k].b = (o.bucket && o.bucket[k]) || BASE[k].b;
    const last = tx.length ? tx[tx.length - 1].d : null;
    const sal = tx.filter(t => t.c === 'Salary');
    // "Got paid" before the bank file shows it: stands in until the real salary is there.
    const prev = sal[sal.length - 1];
    if (o.paid && prev && span(prev.d, o.paid.d) > 7) {
      const t = { d: o.paid.d, p: 'Salary', a: o.paid.a, type: '', r: '', cur: '', iban: '', c: 'Salary', by: 'you', m: 'Salary', k: 'paid', pending: true };
      sal.push(t); tx.push(t);
    }
    const months = [];
    sal.forEach(s => {
      const mid = dt(addDays(s.d, 15)), y = mid.getUTCFullYear(), mo = mid.getUTCMonth();
      const id = y + '-' + String(mo + 1).padStart(2, '0');
      if (months.length && months[months.length - 1].id === id) return; // two salaries in a month: keep the first cycle
      months.push({ id, short: MON[mo], long: MONL[mo] + ' ' + y, start: s.d, pending: !!s.pending });
    });
    const bills = findBills(tx, o), ids = new Map(months.map((m, i) => [m.id, i]));
    for (const b of bills) b.rows.forEach(t => { t.bill = true; t.mo = monthOf(slotOf(t.d, b.day), b.day); });
    const byDay = t => months.findLastIndex(m => t.d >= m.start);
    for (const t of tx) {
      const i = t.in = byDay(t);
      if (!t.mo || i < 0) continue;
      const j = ids.get(t.mo);
      if (j !== undefined) { if (Math.abs(j - i) === 1) t.in = j; }
      else if (i === months.length - 1 && t.mo > months[i].id && span(months[i].start, t.d) < 45) t.in = i + 1; // paid early: waits for the next month to start
    }
    months.forEach((m, i) => {
      const next = months[i + 1];
      m.partial = !next;
      m.end = next ? addDays(next.start, -1) : last > m.start ? last : m.start;
      m.rows = tx.filter(t => t.in === i);
      Object.assign(m, totals(m.rows));
    });
    // Paid early this time last year (December, usually)? Expect the same day.
    months.forEach(m => {
      const ago = months.findIndex(x => x.id === (+m.id.slice(0, 4) - 1) + m.id.slice(4)), after = ago >= 0 && months[ago + 1];
      if (after && +after.start.slice(5, 7) === +m.id.slice(5) && +after.start.slice(8) <= (CFG.payday || 26) - 3) m.early = +after.start.slice(8);
    });
    return { months, tx, last, bills };
  }

  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

  // Payments the rules only guessed at, grouped by name; one at a time for names you want asked each time.
  function unsure(tx) {
    const by = {};
    tx.filter(t => t.weak).forEach(t => {
      const id = t.each ? t.k : t.m, g = (by[id] = by[id] || { id, m: t.m, each: !!t.each, rows: [], amt: 0, guess: t.c });
      g.rows.push(t); g.amt += Math.abs(t.a);
      if (g.guess !== t.c) g.guess = 'Other';
    });
    return Object.values(by).sort((x, y) => y.amt - x.amt);
  }

  // Next payday: the usual day of the month, or the Monday after a weekend.
  function payday(m, o) {
    if (o.payday && span(m.start, o.payday) > 7) return o.payday; // closer than that, it was for the month before
    const d = new Date(Date.UTC(+m.id.slice(0, 4), +m.id.slice(5) - 1, m.early || CFG.payday || 26, 12));
    while (d.getUTCDay() % 6 === 0) d.setUTCDate(d.getUTCDate() + (m.early ? -1 : 1));
    return d.toISOString().slice(0, 10);
  }

  // ---------- Regular bills ----------
  // A bill has a usual day, and its payments drift around it: early, late, over a weekend. Each payment is matched to
  // the nearest usual day, and counts in the month that day belongs to, however payday and the payment moved.
  const EARLY = 4, LATE = 8; // days
  const billKey = t => t.m + '|' + t.c;
  const dom = d => +d.slice(8);
  const ring = (a, b) => { const x = Math.abs(a - b); return Math.min(x, 31 - x); };
  const slotDay = (s, day) => new Date(Date.UTC(Math.floor(s / 12), s % 12 + 1, 0)).getUTCDate() < day ? new Date(Date.UTC(Math.floor(s / 12), s % 12 + 1, 0, 12)) : new Date(Date.UTC(Math.floor(s / 12), s % 12, day, 12));
  // Months counted from year 0; null when the payment is too far from the usual day.
  function slotOf(d, day) {
    const at = +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1, off = s => (dt(d) - slotDay(s, day)) / 864e5;
    const s = [at - 1, at, at + 1].sort((x, y) => Math.abs(off(x)) - Math.abs(off(y)))[0];
    return off(s) >= -EARLY && off(s) <= LATE ? s : null;
  }
  const near = (a, b) => Math.abs(a - b) <= Math.abs(b) * 0.25;
  // One bill among payments of the same name and category. `set` is a usual day you gave it; otherwise it must show a pattern.
  function findBill(rows, set) {
    const same = rows.filter((t, i) => rows.some((x, j) => i !== j && x.a === t.a));
    let day = set;
    if (!day) {
      const close = d => same.filter(t => ring(dom(t.d), d) <= 4).length, far = d => same.reduce((s, t) => s + ring(dom(t.d), d), 0);
      day = [...new Set(same.map(t => dom(t.d)))].sort((x, y) => close(y) - close(x) || far(x) - far(y))[0];
      if (!day) return null;
    }
    const fits = rows.filter(t => slotOf(t.d, day) !== null), last = fits.at(-1), exact = new Set(fits.filter(t => same.includes(t)).map(t => slotOf(t.d, day)));
    // A price that only came once counts when it's close to the usual one and nothing else was paid for that month.
    const mine = fits.filter(t => same.includes(t) || (!exact.has(slotOf(t.d, day)) && (set ? near(t.a, last.a) : same.some(x => near(t.a, x.a)))));
    if (!mine.length) return null;
    const slots = new Map();
    mine.forEach(t => { const k = slotOf(t.d, day), g = slots.get(k) || { n: 0, v: 0 }; g.n++; g.v -= t.a; slots.set(k, g); });
    const at = [...slots.keys()].sort((x, y) => x - y), end = at.at(-1);
    let step = 1;
    if (!set) {
      // A shop you visit often also repeats prices, but on any day and several times a month.
      const drift = mine.reduce((s, t) => s + ring(dom(t.d), day), 0) / mine.length;
      if (at.length < 3 || mine.length < rows.length * 0.6 || drift > 3 || at.slice(-6).some(s => slots.get(s).n > 2)) return null;
      if (at.at(-2) === end - 3 && at.at(-3) === end - 6) step = 3;
      else if (!at.some((s, i) => at[i + 2] - s <= 3)) return null;
    }
    // The latest price, unless it's a one-off.
    const paid = at.map(s => Math.round(slots.get(s).v * 100) / 100), v = paid.indexOf(paid.at(-1)) < paid.length - 1 ? paid.at(-1) : median(paid.slice(-3));
    return { day, step, slots, end, v, rows: mine, t: mine.at(-1), set: !!set };
  }
  function findBills(tx, o) {
    const by = {}, out = [], set = { ...CFG.bills, ...o.bill };
    tx.forEach(t => { if (t.a < 0 && t.fine !== 'Cash' && (CATS[t.c] || api.SIDE.includes(t.c))) (by[billKey(t)] = by[billKey(t)] || []).push(t); });
    for (const k in by) {
      if (set[k] === false) continue;
      let rest = by[k], b = findBill(rest, set[k]);
      for (let n = 0; b && n < 3; n++) { // one name can have several bills
        out.push({ k, m: b.t.m, c: b.t.c, ...b });
        const mine = new Set(b.rows);
        rest = rest.filter(t => !mine.has(t));
        b = findBill(rest);
      }
    }
    return out;
  }
  const monthOf = (s, day) => { const x = s + (day >= (CFG.payday || 26) ? 1 : 0); return Math.floor(x / 12) + '-' + String(x % 12 + 1).padStart(2, '0'); };

  // Bills that belong to this month and haven't been paid yet. Missed last month and again now: it has stopped.
  function billsDue(model, m) {
    return model.bills.filter(b => CATS[b.c]).map(b => {
      const s = +m.id.slice(0, 4) * 12 + +m.id.slice(5) - 1 - (b.day >= (CFG.payday || 26) ? 1 : 0), paid = b.slots.get(s), gap = s - b.end;
      if (paid) { // paid in parts: what's missing is still to come
        const before = b.slots.get(s - b.step);
        return before && before.n > 1 && paid.v <= b.v * 0.75 ? { ...b, v: b.v - paid.v } : null;
      }
      return gap > 0 && (b.set || gap === b.step || (b.step === 1 && gap === 2 && dt(model.last) <= slotDay(s, b.day))) ? b : null;
    }).filter(Boolean).map(({ m, t, v }) => ({ m, t, v })).sort((x, y) => y.v - x.v);
  }

  // The last 30 days we have payments for, shaped like a finished month. Payday and bills drift, so 30 days can hold two
  // of one or none: the latest salary and the latest payment of each monthly bill count, once, wherever they fall.
  function recent(model, n = 30) {
    const end = model.last, start = addDays(end, 1 - n), once = new Set(), skip = new Set();
    const pay = model.months.at(-1).rows.filter(t => t.c === 'Salary').reduce((x, t) => (x && x.a >= t.a ? x : t), null);
    model.tx.forEach(t => { if (t.c === 'Salary') skip.add(t); });
    if (pay) once.add(pay);
    for (const b of model.bills.filter(b => b.step === 1)) {
      const now = b.slots.get(b.end), before = b.slots.get(b.end - 1);
      const s = before && before.n > 1 && now.v <= b.v * 0.75 ? b.end - 1 : b.end; // paid in parts, and the rest is still to come
      const stopped = dt(end) - slotDay(b.end + 1, b.day) > LATE * 864e5;
      b.rows.forEach(t => { skip.add(t); if (slotOf(t.d, b.day) === s && (!stopped || t.d >= start)) once.add(t); });
    }
    const rows = model.tx.filter(t => once.has(t) || (!skip.has(t) && t.d >= start && t.d <= end));
    return { id: 'recent', start, end, partial: false, rows, ...totals(rows) };
  }

  const pack = t => [t.d, t.p, t.a, t.type, t.r, t.cur, t.iban || ''];
  const unpack = ([d, p, a, type, r, cur, iban]) => ({ d, p, a, type, r, cur, iban: iban || '' });

  const api = { CATS, SIDE: [], CLAIM: {}, WHY: {}, claimable, configure, readN26, fresh, build, unsure, median, payday, billsDue, recent, billKey, fmtDay, span, addDays, pack, unpack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MoneyEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
