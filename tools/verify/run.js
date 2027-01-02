// Opens the real app in a phone-sized browser with an invented backend, uses it
// like a person would, and tries to break it. Nothing reaches the real database.
//   node tools/verify/run.js [folder for screenshots] [only the parts that mention this]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const fake = require('./fake.js');

const ROOT = path.resolve(__dirname, '../..');
const OUT = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'verify-'));
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, s) => {
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f)) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Last-Modified': 'Thu, 24 Dec 2026 08:00:00 GMT' }); fs.createReadStream(f).pipe(s);
});

let failed = 0, ran = 0;
const check = (name, ok, got) => { ran++; if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got) + ')'}`); };

{
  // Everything written to config.js is public, so only these two may be.
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  const names = [...yml.matchAll(/window\.(\w+)\s*=/g)].map(m => m[1]).sort();
  check('The website gets no private key', names.join() === 'SUPABASE_ANON_KEY,SUPABASE_URL', names);
}

// The record of the day, picked and tagged on an invented collection.
async function records() {
  const { pickRecord, tagRecord } = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(ROOT, 'supabase/functions/morning/record.js'), 'utf8')));
  const fields = [{ id: 1, name: 'Media Condition', type: 'dropdown', options: ['Mint'] }, { id: 3, name: 'Notes', type: 'textarea' }, { id: 5, name: 'My genre', type: 'dropdown', options: ['House', 'Dub'] }];
  const rec = (id, genre, note) => ({ instance_id: 1000 + id, folder_id: 2, basic_information: { id, title: 'R' + id, artists: [{ name: 'Someone (3)' }] }, notes: [{ field_id: 1, value: 'Mint' }, ...(genre ? [{ field_id: 5, value: genre }] : []), ...(note ? [{ field_id: 3, value: note }] : [])] });
  // 1, 2: both filled in. 3: no video. 4: its only video is gone. 5: no notes. 6: no genre. 7: neither.
  const all = [rec(1, 'House', 'x'), rec(2, 'Dub', 'y'), rec(3), rec(4), rec(5, 'Dub'), rec(6, '', 'Good'), rec(7, '', ' ')], per = 3;
  const video = id => ({ uri: 'https://www.youtube.com/watch?v=' + String(id).padStart(11, id === 4 ? 'g' : 'v'), title: 'Someone - Song' });
  const world = (list, f = fields) => ({ mine: '/me', gone: async id => id.startsWith('g'), get: async p => {
    if (p === '/me/fields') return { fields: f };
    const r = p.match(/^\/releases\/(\d+)$/); if (r) return { tracklist: [{ position: 'A1', title: 'Song' }, { position: 'A2', title: 'Other' }], videos: +r[1] === 3 ? [] : [video(+r[1])] };
    const n = +new URL('http://x' + p).searchParams.get('page'); return { pagination: { pages: Math.ceil(list.length / per) }, releases: list.slice((n - 1) * per, n * per) };
  } });
  const got = {};
  for (let seed = 20270101; seed < 20270161; seed++) { const r = await pickRecord({ ...world(all), seed }); got[r.title] = r; }
  check('Record: only ones with something to fill in and something to play', Object.keys(got).sort().join() === 'R5,R6,R7', Object.keys(got));
  const ask = r => got[r].missing.map(f => f.name + ':' + f.options.join('/')).join(' ');
  check('Record: asks only for what is missing', ask('R5') === 'Notes:' && ask('R6') === 'My genre:House/Dub' && ask('R7') === 'My genre:House/Dub Notes:', [ask('R5'), ask('R6'), ask('R7')]);
  check('Record: shows what is there, never the condition', got.R6.notes.map(n => n.value).join() === 'Good' && got.R5.notes.map(n => n.value).join() === 'Dub' && !got.R7.notes.length);
  const twice = await Promise.all([1, 2].map(() => pickRecord({ ...world(all), seed: 20270105 })));
  check('Record: the same all day', twice[0].title === twice[1].title);
  check('Record: none left to tag gives none', !(await pickRecord({ ...world(all.slice(0, 4)), seed: 1 })).title);
  const typed = await pickRecord({ ...world([rec(1, 'Dub', 'x'), rec(2, 'Dub', 'y'), rec(6, '', 'z')], fields.map(f => f.id === 5 ? { ...f, type: 'textarea', options: undefined } : f)), seed: 1 });
  const often = await pickRecord({ ...world([rec(1, 'Dub', 'Warm-up'), rec(2, 'Dub', 'Warm-up'), rec(5, 'Dub')]), seed: 1 });
  check('Record: notes used more than once can be picked', often.missing[0].options.join() === 'Warm-up' && often.missing[0].free);
  check('Record: a typed genre offers the ones already used', typed.missing[0].options.join() === 'Dub' && typed.missing[0].free === true);

  const tag = { id: 7, name: 'Tag', type: 'dropdown', options: ['Tagged', 'To list', 'Listed', 'Sold'] };
  const sale = async (v, f = [...fields, tag]) => { const r = rec(6, '', 'Good'); if (v) r.notes.push({ field_id: 7, value: v }); return pickRecord({ ...world([r], f), seed: 1 }); };
  const [bare, was, to, sold] = await Promise.all(['', 'Tagged', 'To list', 'Sold'].map(v => sale(v)));
  check('To list: offered, knowing what was there', JSON.stringify([bare.sell, was.sell, to.sell]) === JSON.stringify([['', false], ['Tagged', false], ['', true]].map(([was, on]) => ({ id: 7, value: 'To list', was, on }))), [bare.sell, was.sell, to.sell]);
  check('To list: not once sold, nor without such a field', !sold.sell && /Sold/.test(JSON.stringify(sold.notes)) && !got.R6.sell);
  check('To list: the genre is still asked, not the tag', bare.missing.map(f => f.name).join() === 'My genre' && was.notes.map(n => n.value).join() === 'Good');
  const twiceTag = await sale('', [fields[1], tag]);
  check('To list: never shown twice', !twiceTag.sell && twiceTag.missing[0].options.includes('To list'));

  const at = { folder: 2, release: 6, instance: 1006, field: 5, value: 'Dub' };
  const discogs = ({ status = 204, onlyQuery = false, deaf = false } = {}) => { let v = ''; const log = []; return { log, mine: '/me', call: async (p, o) => {
    log.push(p);
    if (!o.method) return { ok: true, json: async () => ({ releases: [{ instance_id: 9, notes: [{ field_id: 5, value: 'No' }] }, { instance_id: 1006, notes: [{ field_id: 5, value: v }] }] }) };
    const q = new URL('http://x' + p).searchParams.get('value');
    if (status < 300 && !deaf) v = onlyQuery ? q || '' : JSON.parse(o.body).value;
    return { ok: status < 300, status };
  } }; };
  const send = async (o, body = at) => { const d = discogs(o); return [await tagRecord({ ...d, body }), d.log]; };
  const [ok, log] = await send();
  check('Tag: written to the right place, and read back', ok === 200 && log[0] === '/me/folders/2/releases/6/instances/1006/fields/5' && log.length === 2, log);
  check('Tag: also when Discogs reads it from the address', (await send({ onlyQuery: true }))[0] === 200);
  check('Tag: not saved is never called saved', (await send({ deaf: true }))[0] === 422);
  check('Tag: busy means later, refused means no', (await send({ status: 429 }))[0] === 503 && (await send({ status: 500 }))[0] === 503 && (await send({ status: 403 }))[0] === 422);
  const odd = await Promise.all([{ ...at, folder: '../..' }, { ...at, field: 0 }, { ...at, value: null }, { ...at, value: 'x'.repeat(2001) }, null].map(b => send({}, b)));
  check('Tag: odd requests never reach Discogs', odd.every(([s, l]) => s === 400 && !l.length));
}

{
  // Months end on the day the salary comes in.
  const E = require(path.join(ROOT, 'money-engine.js'));
  E.configure({ payday: 26, cats: { Shopping: { b: 'wants' }, Sport: { b: 'wants' } }, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Sport', p: 'Shop' }], groups: {}, fix: { '2026-11-28|Shop|-10': 'Sport' } });
  const t = (d, p, a) => ({ d, p, a, type: '', r: '', cur: '', iban: '' });
  const rows = [t('2025-11-26', 'Boss', 100), t('2025-12-22', 'Boss', 100), t('2026-01-26', 'Boss', 100), t('2026-10-26', 'Boss', 100), t('2026-11-26', 'Boss', 100), t('2026-11-28', 'Shop', -10), t('2026-12-22', 'Shop', -5)];
  const ms = o => E.build(rows, o).months, last = o => ms(o).at(-1);
  check('December pay is expected early if it was last year', E.payday(last({}), {}) === '2026-12-22', E.payday(last({}), {}));
  check('Other months keep the usual payday, Monday after a weekend', E.payday(ms({})[2], {}) === '2026-02-26' && E.payday(ms({})[3], {}) === '2026-11-26');
  const paid = { paid: { d: '2026-12-22', a: 120 } }, p = ms(paid);
  check('Got paid closes the month the day before', p.at(-2).end === '2026-12-21' && !p.at(-2).partial && p.at(-2).spent === 10 && p.at(-1).id === '2027-01' && p.at(-1).income === 120 && p.at(-1).spent === 5, p.slice(-2).map(m => [m.id, m.end, m.spent, m.income]));
  const real = E.build([...rows, t('2026-12-23', 'Boss', 111)], paid).months;
  const early = E.build([...rows, t('2026-12-23', 'Boss', 111)], {}).months.at(-1);
  check('A payday set for the month that ended is not used for the next one', E.payday(early, { payday: '2026-12-28' }) === '2027-01-26' && E.payday(early, { payday: '2027-01-22' }) === '2027-01-22', E.payday(early, { payday: '2026-12-28' }));
  check('The real salary replaces it', real.length === p.length && real.at(-1).income === 111 && !real.at(-1).pending && real.at(-1).start === '2026-12-23');
  E.configure({ payday: 26, cats: { Coffee: { b: 'wants' }, Bars: { b: 'wants' }, Cash: { b: 'wants' } }, groups: { Old: ['Coffee'] }, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Coffee', p: 'Cafe' }, { c: 'Bars', p: 'Pub' }, { c: 'Cash', p: 'Atm' }],
    simple: { cats: { 'Eat out': { b: 'wants' }, Other: { b: 'wants' }, Fun: { b: 'wants' } }, into: { Coffee: 'Eat out', Bars: 'Eat out', Cash: 'Other', 'Friends & family': 'Other' } } });
  const few = E.build([t('2026-11-26', 'Boss', 100), t('2026-11-27', 'Cafe', -3), t('2026-11-28', 'Pub', -7), t('2026-11-29', 'Atm', -20), t('2026-11-30', 'Someone', 5), t('2026-12-01', 'Fair', -9)], { merchant: { Pub: 'Bars', Fair: 'Fun' } }).months[0];
  check('A shorter list takes in every payment, also ones tagged with an old name', few.cats['Eat out'] === 10 && few.cats.Other === 15 && few.cats.Fun === 9 && few.spent === 34, few.cats);
  E.configure({ payday: 26, cats: { Food: { b: 'wants' }, Lunch: { b: 'needs' } }, groups: {}, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Lunch', p: 'Diner', wd: 1, min: 7, max: 13 }, { c: 'Food', p: 'Diner' }],
    simple: { cats: { Food: { b: 'wants' }, Lunch: { b: 'needs' } }, into: {}, claim: { Lunch: 7.5 } } });
  const lun = E.build([t('2026-11-26', 'Boss', 100), t('2026-11-27', 'Diner', -12), t('2026-11-27', 'Diner', -8), t('2026-11-28', 'Diner', -12), t('2026-11-30', 'Diner', -7), t('2026-12-01', 'Diner', -20), t('2026-12-02', 'Diner', -6)], {}).months[0];
  const cl = E.claimable(lun.rows.filter(x => x.c === 'Lunch'), 7.5);
  check('Lunch is weekdays and the usual amount only', lun.cats.Lunch === 27 && lun.cats.Food === 38, lun.cats);
  check('What work pays back counts once a day, up to the limit', cl.days === 2 && cl.sum === 14.5, cl);
  E.configure({ payday: 26, cats: { Flat: { b: 'needs' }, Food: { b: 'needs' } }, groups: {}, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Flat', p: 'Tenant|Landlord' }, { c: 'Food', p: 'Shop' }],
    simple: { cats: { Food: { b: 'needs' } }, into: { Flat: 'Sublet' }, side: ['Sublet'] } });
  const pass = E.build([t('2026-11-26', 'Boss', 100), t('2026-11-27', 'Tenant', 90), t('2026-11-28', 'Landlord', -95), t('2026-11-29', 'Shop', -10)], {}).months[0];
  check('Money that passes through is neither earned nor spent', pass.income === 100 && pass.spent === 10 && pass.kept === 90 && pass.side.Sublet === -5, pass);
  E.configure({ payday: 26, cats: { Shopping: { b: 'wants' }, Sport: { b: 'wants' } }, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Sport', p: 'Shop' }], groups: {}, fix: { '2026-11-28|Shop|-10': 'Sport' } });
  check('Changing a whole shop also changes its one-offs', ms({ merchant: { Shop: 'Shopping' } }).at(-1).cats.Shopping === 15);
  E.configure({ payday: 26, cats: { Home: { b: 'needs' }, Sport: { b: 'wants' } }, groups: {}, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Home', p: 'Landlord|Gym' }, { c: 'Sport', p: 'Shop' }] });
  const bills = ['2026-09-27', '2026-10-27', '2026-11-27', '2026-12-24'].map(d => t(d, 'Landlord', -50)), gym = ['2026-09-22', '2026-10-22', '2026-11-22'].map(d => t(d, 'Gym', -20));
  const win = (more, o = {}) => E.recent(E.build([...rows, ...bills, ...gym, ...more].sort((a, b) => a.d < b.d ? -1 : 1), o));
  const two = win([t('2026-12-24', 'Shop', -7)], paid);
  check('30 days: two paydays and two rents inside, each counts once', two.start === '2026-11-25' && two.income === 120 && two.rows.filter(x => x.p === 'Landlord').length === 1, two);
  check('30 days: a bill that is a few days late still counts once', two.rows.filter(x => x.p === 'Gym').length === 1 && two.spent === 10 + 5 + 7 + 50 + 20, two.spent);
  const none = win([t('2027-01-25', 'Shop', -7)]);
  check('30 days: no payday inside still has one salary, and a bill that stopped is gone', none.start === '2026-12-27' && none.income === 100 && !none.rows.some(x => x.p === 'Gym') && none.rows.filter(x => x.p === 'Landlord').length === 1 && none.spent === 57, none);
  // Regular bills
  E.configure({ payday: 26, cats: { Home: { b: 'needs' }, Fun: { b: 'wants' } }, groups: {}, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Home', p: 'Landlord|Power|Licence' }, { c: 'Fun', p: '.' }] });
  const mon = i => `2026-${String(i).padStart(2, '0')}`;
  const pays = [5, 6, 7, 8, 9, 10].map(i => t(`${mon(i)}-26`, 'Boss', 2000));
  const bl = [...pays, t('2026-11-23', 'Boss', 2000), // paid early
    ...[6, 7, 8, 9, 10, 11].map(i => t(`${mon(i)}-24`, 'Stream', -12)), // after payday in November, before it otherwise
    ...['05-30', '07-02', '07-31', '09-04', '10-01', '10-31'].map(d => t('2026-' + d, 'Landlord', -800)),
    ...[6, 7, 8, 9].map(i => t(`${mon(i)}-10`, 'Old Gym', -30)),
    ...['06-15', '09-15'].map(d => t('2026-' + d, 'Licence', -55)), t('2026-03-15', 'Licence', -55),
    ...['06-03', '06-19', '07-08', '07-27', '08-12', '08-21', '09-02', '09-16', '10-07', '10-29'].map(d => t('2026-' + d, 'Cafe', -9))].sort((x, y) => x.d < y.d ? -1 : 1);
  const bm = (l = bl, o = {}) => E.build(l, o), owed = (x = bm()) => E.billsDue(x, x.months.at(-1)).map(b => `${b.m} ${b.v}`).join(', ');
  const count = (x, n) => x.months.map(y => y.rows.filter(z => z.m === n).length).join('');
  check('Every bill is set aside from payday, also quarterly; not a shop or one that stopped', owed() === 'Landlord 800, Licence 55, Stream 12', owed());
  check('A bill counts once a month, whichever side of payday it lands on', count(bm(), 'Stream') === '1111110' && count(bm(), 'Landlord') === '1111110', [count(bm(), 'Stream'), count(bm(), 'Landlord')]);
  const kept = x => x.months.at(-1).income - x.months.at(-1).spent - E.billsDue(x, x.months.at(-1)).reduce((s, b) => s + b.v, 0);
  const came = bm([...bl, t('2026-12-02', 'Landlord', -800)]), half = bm([...bl.filter(x => x.p !== 'Landlord'), ...['08-31', '09-30', '10-31'].flatMap(d => [t('2026-' + d, 'Landlord', -400), t('2026-' + d, 'Landlord', -400)]), t('2026-12-01', 'Landlord', -400)].sort((x, y) => x.d < y.d ? -1 : 1));
  check('The real payment replaces the expected one', !/Landlord/.test(owed(came)) && kept(came) === kept(bm()), [kept(came), kept(bm())]);
  check('Paid in two parts: the second is still set aside', /Landlord 400/.test(owed(half)), owed(half));
  check('Next month\'s rent paid before payday waits for next month', count(bm([...bl, t('2026-12-01', 'Landlord', -800), t('2026-12-30', 'Landlord', -800)]), 'Landlord') === '1111111');
  check('You can say what is a bill and what is not', owed(bm([...bl, t('2026-12-04', 'Power', -70)].filter(x => x.d < '2026-11-23' || x.p === 'Boss' || x.p === 'Power'), { bill: { 'Stream|Fun': false } })) === 'Landlord 800, Licence 55' && /Power 70/.test(owed(bm([...bl.slice(0, -1), t('2026-10-29', 'Power', -70), bl.at(-1)].sort((x, y) => x.d < y.d ? -1 : 1), { bill: { 'Power|Home': 29 } }))));
  check('A bill you switched on, before its first payment is in, breaks nothing', bm(bl, { bill: { 'Cafe|Fun': 25, 'Nobody|Fun': 3 } }).months.length === 7);
  E.configure({ payday: 26, cats: { Shopping: { b: 'wants' }, Sport: { b: 'wants' } }, rules: [{ c: 'Salary', p: 'Boss' }, { c: 'Sport', p: 'Shop' }], groups: {}, fix: { '2026-11-28|Shop|-10': 'Sport' } });
  // Uploads that overlap
  const held = [t('2026-12-01', 'Cafe', -3), t('2026-12-02', 'Cafe', -3), t('2026-12-05', 'PAYPAL *OLDNAME', -40), t('2026-12-06', 'Shop 12', -7)], adds = (...l) => E.fresh(held, l).map(x => x.d + x.p + x.a);
  check('Overlapping uploads add nothing twice', !adds(...held).length && !adds(...held.slice(1, 3)).length && !E.fresh([...held, ...E.fresh(held, held)], held).length);
  check('Real repeats on one day all count', adds(...held, t('2026-12-06', 'Shop 12', -7)).length === 1 && E.fresh([], [held[0], held[0]]).length === 2);
  check('A payment the bank renamed or moved a little is not a new one', !adds(held[0], held[1], t('2026-12-05', 'New Name', -40), t('2026-12-08', 'Shop 12', -7)).length, adds(held[0], held[1], t('2026-12-05', 'New Name', -40), t('2026-12-08', 'Shop 12', -7)));
  check('The same price elsewhere or later is a new one', adds(...held, t('2026-12-06', 'Bakery', -7), t('2026-12-07', 'Shop 12', -7), t('2026-12-20', 'Cafe', -3)).length === 3);
  const ask = E.unsure(E.build([t('2026-12-01', 'Shop', -4), t('2026-12-08', 'Shop', -5), t('2026-12-09', 'Shop', -6), t('2026-12-10', 'Shop', -7)], { ask: { Shop: '2026-12-01' }, txn: { '2026-12-10|Shop|-7': 'Shopping' } }).tx);
  check('A shop you want asked comes back one payment at a time, with a guess', ask.length === 2 && ask.every(g => g.each && g.rows.length === 1 && g.guess === 'Sport'), ask);
}

// Planned tasks as Google events, on an invented calendar that behaves like Google's.
async function calendar() {
  const { saveEvent, eventId, googleToken } = await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(ROOT, 'supabase/functions/morning/calendar.js'), 'utf8')));
  const google = (fail) => { const all = {}, log = []; return { all, log, call: async (p, o) => {
    log.push(o.method + p); if (fail) return { ok: false, status: fail[0], text: async () => fail[1] || '' };
    const id = p.slice(1), b = o.body && JSON.parse(o.body), say = status => ({ ok: status < 300, status, text: async () => '' });
    if (o.method === 'POST') { if (all[b.id]) return say(409); all[b.id] = b; return say(200); }
    if (!all[id]) return say(404);
    if (o.method === 'DELETE') { if (all[id].status === 'cancelled') return say(410); all[id].status = 'cancelled'; return say(204); }
    Object.assign(all[id], b); return say(200);
  } }; };
  const ev = { text: 'Call', day: '2026-12-31', time: '23:30', tz: 'Europe/Berlin' }, g = google(), put = (event, id = 'td-l1') => saveEvent({ call: g.call, body: { id, event } }), one = () => g.all[eventId('td-l1')];
  check('Event: made once, one hour, also past midnight', await put(ev) === 200 && await put(ev) === 200 && Object.keys(g.all).length === 1 && one().start.dateTime === '2026-12-31T23:30:00' && one().end.dateTime === '2027-01-01T00:30:00' && one().end.timeZone === 'Europe/Berlin', g.all);
  check('Event: its id is one Google accepts', /^[a-v0-9]{5,1024}$/.test(eventId('td-l1')) && eventId('a') !== eventId('b'));
  one().location = 'Here'; await put({ ...ev, time: '08:00' });
  check('Event: moving it keeps what was added in Google', one().start.dateTime === '2026-12-31T08:00:00' && one().location === 'Here');
  check('Event: removed, twice is fine, and Undo brings it back', await put(null) === 200 && await put(null) === 200 && one().status === 'cancelled' && await put(ev) === 200 && one().status === 'confirmed' && await put(null, 'never') === 200);
  const fails = await Promise.all([[429], [500], [403, 'rateLimitExceeded'], [403, 'forbidden'], [401]].map(f => saveEvent({ call: google(f).call, body: { id: 'a', event: ev } })));
  check('Event: busy means later, refused means no', fails.join() === '503,503,503,422,422', fails);
  const quiet = google(), odd = await Promise.all([null, {}, { id: '../x', event: ev }, { id: 'a' }, ...[{ day: '2026-02-30' }, { time: '24:00' }, { text: ' ' }, { text: 'x'.repeat(1001) }, { tz: 'a b' }, { day: 5 }].map(p => ({ id: 'a', event: { ...ev, ...p } }))].map(body => saveEvent({ call: quiet.call, body })));
  check('Event: odd requests never reach Google', odd.every(s => s === 400) && !quiet.log.length, odd);
  const { privateKey, publicKey } = require('crypto').generateKeyPairSync('rsa', { modulusLength: 2048 }); let asked;
  const token = await googleToken({ account: { client_email: 'robot@example.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }, fetch: async (u, o) => { asked = o.body.get('assertion').split('.'); return { ok: true, json: async () => ({ access_token: 'T' }) }; } });
  const claims = JSON.parse(Buffer.from(asked[1], 'base64url'));
  check('Event: signs in as the robot, for events only', token === 'T' && claims.iss === 'robot@example.com' && /calendar\.events$/.test(claims.scope) && require('crypto').verify('sha256', Buffer.from(asked[0] + '.' + asked[1]), publicKey, Buffer.from(asked[2], 'base64url')));
}

(async () => {
  await records();
  await calendar();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const home = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();

  async function open({ width = 393, height = 852, scheme = 'light', prefs = {}, data = {}, now = fake.NOW } = {}) {
    const d = { ...structuredClone({ habits: fake.habits, entries: fake.entries, tasks: fake.tasks, todos: fake.todos, money: fake.money, ical: fake.ical, record: fake.record, prefs: [], weather: fake.weather() }), ...data };
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: scheme, timezoneId: 'Europe/Berlin', locale: 'en-GB', serviceWorkers: 'block' });
    const net = { down: false }, writes = [], errors = [];
    const json = (r, body, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    await ctx.route(u => !u.href.startsWith(home), async r => {
      const q = r.request(), u = new URL(q.url());
      if (net.down) return r.abort('internetdisconnected');
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      if (u.searchParams.get('source') === 'record') { net.picked = (net.picked || 0) + 1; return json(r, d.record); }
      if (u.searchParams.get('source') === 'tag') { writes.push({ table: 'discogs', method: q.method(), body: q.postDataJSON() }); return json(r, {}, net.discogs || 200); }
      if (u.searchParams.get('source') === 'event') { writes.push({ table: 'google', method: q.method(), body: q.postDataJSON() }); return json(r, {}, net.google || 200); }
      if (u.origin === 'https://www.youtube.com') return r.fulfill({ contentType: 'text/html', body: fake.youtube });
      if (u.pathname.endsWith('/functions/v1/morning')) return r.fulfill({ status: 200, contentType: 'text/calendar', headers: { 'Access-Control-Allow-Origin': '*' }, body: d.ical });
      if (u.hostname.startsWith('geocoding')) return json(r, { results: [{ latitude: 52.5, longitude: 13.4 }] });
      if (u.hostname.includes('open-meteo')) return json(r, d.weather);
      const m = u.pathname.match(/\/rest\/v1\/(\w+)/);
      if (!m) return r.abort();
      const table = m[1];
      if (q.method() === 'GET') return json(r, +u.searchParams.get('offset') ? [] : d[table] || []);
      const body = q.postDataJSON();
      writes.push({ table, method: q.method(), body, query: u.search });
      const rows = d[table] = d[table] || [];
      if (q.method() === 'POST') {
        const same = x => table === 'entries' ? x.habit_id === body.habit_id && x.date === body.date : ['money', 'prefs'].includes(table) ? x.key === body.key : x.id === body.id;
        const i = rows.findIndex(same);
        if (i < 0) rows.push(body); else rows[i] = { ...rows[i], ...body };
        d[table] = d[table].filter(x => !x.deleted);
      } else if (table === 'entries') d.entries = rows.filter(x => !(u.search.includes(x.habit_id) && u.search.includes(x.date)));
      return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await ctx.route(home + 'config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.SUPABASE_URL='https://fake.supabase.co';window.SUPABASE_ANON_KEY='fake';" }));
    await ctx.addInitScript(([p]) => {
      if (localStorage.getItem('verify.signedin')) return; // once, so a sign-out lasts
      localStorage.setItem('verify.signedin', '1');
      localStorage.setItem('habits.session', JSON.stringify({ access_token: 'fake', refresh_token: 'fake', expires_at: 4e9, email: 'someone@example.com' }));
      localStorage.setItem('home.prefs', JSON.stringify(p));
    }, [prefs]);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.install({ time: new Date(now) });
    await page.goto(home);
    await page.waitForSelector('.pane:nth-child(2) .head');
    // Loaded and drawn, however slow the machine is.
    await page.waitForFunction(() => S.ready && M.tried && localStorage.getItem('home.extras.v1'), null, { timeout: 20000 });
    await page.waitForTimeout(900);
    return { ctx, page, d, writes, errors, net, pane: page.locator('.pane:not([inert])') };
  }
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
  const sideways = page => page.evaluate(() => {
    const w = innerWidth, bad = [];
    for (const n of document.querySelectorAll('.pane:not([inert]) *, .page:not([hidden]) *')) {
      if (n.closest('.pills, svg')) continue; // these scroll on purpose
      const r = n.getBoundingClientRect();
      if (r.width && (r.right > w + 1 || r.left < -1)) bad.push(n.className || n.tagName);
    }
    return bad.slice(0, 5);
  });
  const wrote = (a, table, f) => a.writes.some(w => w.table === table && f(w));

  const groups = [];
  // --- Today
  groups.push(async () => {
    const a = await open(), { page, pane } = a;
    await shot(page, 'today');
    check('Today shows every habit', await pane.locator('.tile').count() === 8, await pane.locator('.tile').count());
    check('Today shows the tasks in the day, and no list or Add under the habits', await pane.locator('.events .task').count() === 3 && await pane.locator('.tasks, .add').count() === 0);
    check('The day is above the habits', await pane.evaluate(n => n.querySelector('.events').getBoundingClientRect().bottom <= n.querySelector('.tiles').getBoundingClientRect().top));
    check('Calendar shows', (await pane.locator('.events').innerText()).includes('Dentist'));

    check('Record of the day shows', (await pane.locator('.record').innerText()).includes('Example Record'));

    await pane.locator('.tile').nth(3).tap();
    await page.waitForTimeout(400);
    check('Ticking a habit saves it for today', wrote(a, 'entries', w => w.body?.date === fake.day(0) && w.body.habit_id === fake.habits[3].id));
    await pane.locator('.tile').nth(3).tap();
    await page.waitForTimeout(400);
    check('Tapping again removes the tick', wrote(a, 'entries', w => w.method === 'DELETE'));

    const box = await pane.locator('.tile-img').evaluateAll(l => l.map(n => { const r = n.getBoundingClientRect(), i = n.firstChild; return Math.abs(r.width - r.height) < 1 && getComputedStyle(n).paddingTop === '0px' && getComputedStyle(i).position === 'absolute'; }));
    check('Habit tiles are square, whatever is inside', box.length === 8 && box.every(Boolean), box);

    await page.locator('#btn-next').tap(); await page.waitForTimeout(1200);
    check('Next day opens', (await page.locator('.pane:not([inert]) h1').innerText()) === 'Tomorrow');
    await page.locator('#btn-today').tap(); await page.waitForTimeout(1200);
    check('Today button comes back', (await page.locator('.pane:not([inert]) h1').innerText()) === 'Today');

    a.net.down = true;
    await pane.locator('.tile').nth(5).tap();
    await page.waitForTimeout(300);
    await page.reload(); await page.waitForTimeout(900);
    check('Offline: the tick survives a restart', await page.locator('.pane:not([inert]) .tile').nth(5).getAttribute('aria-checked') === 'true');
    a.net.down = false;
    await page.evaluate(() => dispatchEvent(new Event('online'))); await page.waitForTimeout(900);
    check('Back online: it is sent', wrote(a, 'entries', w => w.body?.habit_id === fake.habits[5].id && w.body.date === fake.day(0)));
    check('No errors on Today', !a.errors.length, a.errors);
    await a.ctx.close();
  });

  // --- At a glance: next event and money
  groups.push(async () => {
    const a = await open(), { page, pane } = a, text = () => pane.locator('.glance').innerText();
    check('Glance shows money per day', /€165\s*a day/.test(await text()), await text());
    await page.locator('#btn-next').tap(); await page.waitForTimeout(1200);
    check('Other days have no glance', await page.locator('.pane:not([inert]) .glance').count() === 0);
    await page.locator('#btn-today').tap(); await page.waitForTimeout(1200);
    await page.locator('.pane:not([inert]) [data-go=money]').tap(); await page.waitForTimeout(300);
    check('Tapping money opens Money', await page.locator('#view-money').isVisible() && /€165 a day/.test(await page.locator('#view-money').innerText()));
    check('No errors at a glance', !a.errors.length, a.errors);
    await a.ctx.close();

    const long = await open({ width: 320, height: 568, prefs: { size: 3 }, data: { ical: fake.ical.replace('Dentist', 'A very long appointment name <i>that</i> keeps going and going') } });
    const badly = await sideways(long.page);
    check('A long event name wraps, never as HTML', !badly.length && await long.pane.locator('.events i').count() === 0, badly);
    await shot(long.page, 'today-long-event');
    await long.ctx.close();
    const allDay = fake.ical.replace('END:VCALENDAR', 'BEGIN:VEVENT\r\nUID:run\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261225\r\nSUMMARY:Easy run\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:habits7431@google.com\r\nDTSTART:20261224T180000\r\nSUMMARY:Our own event\r\nEND:VEVENT\r\nEND:VCALENDAR');
    const run = await open({ data: { ical: allDay, prefs: [{ key: 'time:t1', value: '18:00' }] } }), day = () => run.pane.locator('.events > div').evaluateAll(l => l.map(n => n.innerText.replace(/\s+/g, ' ').trim()).join('|'));
    check('A busy day starts at what is still to come, and says how much more', /^• Easy run\|14:30 Dentist\|18:00 Call the plumber\|19:00 Dinner with friends\|• Send/.test(await day()) && /\+2/.test(await run.pane.locator('.more').innerText()), await day());
    await shot(run.page, 'today-busy');
    await run.pane.locator('.more').tap(); await run.page.waitForTimeout(200);
    check('One tap shows the whole day, in order', /^• Easy run\|08:00 Stand-up\|14:30 Dentist\|18:00 Call the plumber\|19:00/.test(await day()), await day());
    check('A task is not there again as its own event', !/Our own event/.test(await run.pane.innerText()));
    check('What is over is grey', await run.pane.locator('.events .over').allInnerTexts().then(l => l.length === 1 && /Stand-up/.test(l[0])));
    await run.ctx.close();
    const old = await open({ data: { money: fake.money.slice(0, -1) } });
    check('Old payments: says so, gives no number', /days old/.test(await old.pane.locator('.glance').innerText()) && !/€/.test(await old.pane.locator('.glance').innerText()));
    await old.ctx.close();
    const over = await open({ data: { money: [...fake.money.slice(0, -1), { key: 'rows-2026-12', value: [['2026-12-22', 'Noodle Bar', -2000, 'Presentment', '', 'EUR', '']] }] } });
    check('Overspent: says so', /over budget/.test(await over.pane.locator('.glance').innerText()));
    await over.ctx.close();
  });

  // --- Lists and Money
  groups.push(async () => {
    const a = await open(), { page } = a;
    await page.locator('#tabs [data-v=lists]').tap(); await page.waitForTimeout(300);
    const pills = () => page.locator('.pills .pill').evaluateAll(l => l.map(n => n.firstChild.textContent.trim() || '+').join());
    const L = page.locator('#view-lists'), chosen = () => L.locator('.pill[aria-pressed=true]').innerText();
    check('Planned first and selected, then Groceries', /^Planned,Groceries,/.test(await pills()) && /^Planned/.test(await chosen()), await pills());
    check('Planned has what is missed, today and tomorrow, in order', await L.locator('.item .text').allInnerTexts().then(l => l.join()) === 'Book train tickets,Call the plumber,Send the invoice,Pick up the parcel,Water the plants', await L.locator('.item').allInnerTexts());
    await shot(page, 'lists-planned');
    // A new task: today at 18:00 unless told otherwise
    const add = L.locator('.add input'), google = () => a.writes.filter(w => w.table === 'google').at(-1)?.body;
    await add.tap(); await add.fill('<b>odd & "quoted"</b>'); await page.waitForTimeout(100); await shot(page, 'lists-add');
    check('Adding offers a day and a time, 18:00 today', await L.locator('.plan .chip[aria-pressed=true]').allInnerTexts().then(l => l.join()) === 'Today,18:00');
    await add.press('Enter'); await page.waitForTimeout(400);
    const made = a.writes.find(w => w.table === 'tasks' && /odd/.test(w.body.text));
    check('A new task is saved with its day and time', made?.body.day === fake.day(0) && wrote(a, 'prefs', w => w.body.key === 'time:' + made.body.id && w.body.value === '18:00'));
    check('and becomes an event', JSON.stringify(google()) === JSON.stringify({ id: made.body.id, event: { text: '<b>odd & "quoted"</b>', day: fake.day(0), time: '18:00', tz: 'Europe/Berlin' } }), google());
    check('Text is never read as HTML', await L.locator('.item b').count() === 0);
    check('The next one can be typed at once', await add.evaluate(n => n === document.activeElement && !n.value));
    await add.fill('Later'); await L.locator('.chip', { hasText: 'Tomorrow' }).tap(); await L.locator('.chip', { hasText: '20:00' }).tap();
    check('Choosing keeps the text and the keyboard', await add.inputValue() === 'Later' && await add.evaluate(n => n === document.activeElement));
    await L.locator('.adder .mini').tap(); await page.waitForTimeout(400);
    check('Another day and time', google().event.day === fake.day(1) && google().event.time === '20:00', google());
    await add.fill('Sometime'); await L.locator('.chip', { hasText: 'No day' }).tap(); await add.press('Enter'); await page.waitForTimeout(400);
    check('No day: a plain item in Inbox, no event', wrote(a, 'todos', w => w.body.text === 'Sometime' && !w.body.label) && google().event.text === 'Later');
    await add.fill('Half typed'); await page.locator('h1', { hasText: 'Lists' }).tap(); await page.evaluate(() => document.activeElement.blur()); await page.waitForTimeout(500);
    await page.reload(); await page.waitForTimeout(900); await page.locator('#tabs [data-v=lists]').tap(); await page.waitForTimeout(200);
    check('What is half typed survives a restart', await add.inputValue() === 'Half typed');
    await add.fill(''); await page.evaluate(() => document.activeElement.blur()); await page.waitForTimeout(400);
    // An item that gets a day
    await L.locator('.pill', { hasText: 'Home' }).tap();
    check('A new item in a list has no day by itself', await L.locator('.plan .chip[aria-pressed=true]').first().evaluate(n => n.textContent) === 'No day');
    await L.locator('.item .when').first().tap(); await page.waitForTimeout(500);
    const S_ = page.locator('#sheet'); await S_.locator('.chip', { hasText: 'Tomorrow' }).tap(); await page.waitForTimeout(400); await shot(page, 'plan-sheet');
    check('A list item can get a day, 18:00 by default', wrote(a, 'tasks', w => w.body.id === 'td-l1' && w.body.day === fake.day(1)) && google().id === 'td-l1' && google().event.time === '18:00', google());
    await S_.locator('input[type=date]').fill('2027-01-09'); await S_.locator('input[type=time]').fill('07:15'); await page.waitForTimeout(400);
    check('Any other day and time', google().event.day === '2027-01-09' && google().event.time === '07:15', google());
    await page.locator('#sheet-close').tap(); await page.waitForTimeout(500);
    check('It stays in its list and says when', /Fix the lamp\s*9 Jan 07:15/.test(await L.locator('.item').first().innerText()), await L.locator('.item').first().innerText());
    await L.locator('.item-main').first().tap(); await page.waitForTimeout(400);
    check('Ticking it ticks both', wrote(a, 'tasks', w => w.body.id === 'td-l1' && w.body.done) && wrote(a, 'todos', w => w.body.id === 'l1' && w.body.done));
    await L.locator('.item-main').first().tap(); await L.locator('.item .when').first().tap(); await page.waitForTimeout(500);
    await S_.locator('.chip', { hasText: 'No day' }).tap(); await page.waitForTimeout(400); await page.locator('#sheet-close').tap(); await page.waitForTimeout(500);
    check('No day again: the event goes, the item stays', google().id === 'td-l1' && google().event === null && await L.locator('.item', { hasText: 'Fix the lamp' }).count() === 1, google());
    // Removing a list
    const hold = async n => { const b = await n.boundingBox(); await page.mouse.move(b.x + 20, b.y + 20); await page.mouse.down(); await page.waitForTimeout(600); await page.mouse.up(); await page.waitForTimeout(150); };
    await hold(L.locator('.pill', { hasText: 'Home' }));
    check('Holding a pill shows crosses, not on Planned, Groceries or Inbox', await L.locator('.drop:visible').count() === 1 && await L.locator('[aria-label="Remove Home"]').isVisible());
    await shot(page, 'lists-remove');
    await L.locator('[aria-label="Remove Home"]').tap(); await page.waitForTimeout(400);
    check('The cross removes the list, its items go to Inbox', !/Home/.test(await pills()) && a.d.todos.filter(t => ['l1', 'l2'].includes(t.id)).every(t => !t.label) && /^Planned/.test(await chosen()), await pills());
    await page.locator('#toast button').tap(); await page.waitForTimeout(400);
    check('Undo brings the list and its items back', /Home/.test(await pills()) && a.d.todos.filter(t => ['l1', 'l2'].includes(t.id)).every(t => t.label === 'Home'));
    await page.locator('h1', { hasText: 'Lists' }).tap(); await page.waitForTimeout(100);
    check('A tap elsewhere puts the crosses away', await L.locator('.drop:visible').count() === 0);
    await L.locator('.pill', { hasText: 'Home' }).tap(); await page.locator('#tabs [data-v=today]').tap(); await page.locator('#tabs [data-v=lists]').tap();
    check('Coming back starts at Planned', /^Planned/.test(await chosen()));
    await shot(page, 'lists');
    await page.locator('#tabs [data-v=money]').tap(); await page.waitForTimeout(500);
    check('Money shows what is left', /left to spend/.test(await page.locator('#view-money').innerText()));
    await shot(page, 'money');
    check('No errors on Lists and Money', !a.errors.length, a.errors);
    await a.ctx.close();

    // Twelve lists and big text: all in view sideways
    const names = ['Shoes', 'Movies', 'Groceries', 'Gifts', 'Home', 'Books', 'Music', 'Clothes', 'Websites', 'Travel', 'A list with quite a long name', 'Garden'];
    const todos = names.map((n, i) => ({ id: 'n' + i, text: 'Something', label: n, kind: 'list', done: false, created_at: i, done_at: null }));
    for (const [name, o] of [['lists-many', {}], ['lists-many-small', { width: 320, height: 568, prefs: { size: 3 }, scheme: 'dark' }]]) {
      const b = await open({ ...o, data: { todos } });
      await b.page.locator('#tabs [data-v=lists]').tap(); await b.page.waitForTimeout(200);
      const bad = await sideways(b.page);
      check(`Every list shows without scrolling sideways: ${name}`, !bad.length && await b.page.locator('.pill-box').count() === 13 && await b.page.locator('.pills').evaluate(n => n.scrollWidth <= n.clientWidth), bad);
      await shot(b.page, name);
      await b.page.locator('.add input').focus(); await b.page.waitForTimeout(200);
      check(`The days stay above the keyboard: ${name}`, await b.page.locator('.adder').evaluate(n => n.getBoundingClientRect().top < innerHeight * .35));
      check(`Picking a day fits too: ${name}`, !(await sideways(b.page)).length); await shot(b.page, name + '-add');
      await b.ctx.close();
    }

    // Google not answering, or saying no
    const g = await open(), tell = id => g.page.evaluate(id => { commit(...taskOps({ id, text: 'x', done: false, done_at: null }, { day: dayKey(today()), position: 0 }, '18:00')); setTick(S.habits[1], dayKey(today()), !ticked(S.habits[1], dayKey(today()))); }, id);
    g.net.google = 503; await tell('e1'); await g.page.waitForTimeout(500);
    check('Google away: the rest is saved, the event waits', wrote(g, 'entries', () => true) && await g.page.evaluate(() => queue.map(q => q.t).join()) === 'event');
    g.net.google = 200; await g.page.evaluate(() => flush()); await g.page.waitForTimeout(300);
    check('and goes out later', await g.page.evaluate(() => queue.length) === 0);
    g.net.google = 422; await tell('e2'); await g.page.waitForTimeout(400);
    check('Google says no: it tells you, the task stays', /calendar/.test(await g.page.locator('#toast').innerText()) && await g.page.evaluate(() => queue.length === 0 && S.tasks.some(t => t.id === 'e2')));
    await g.ctx.close();
    const ev = await open({ now: '2026-12-24T20:10:00+01:00' });
    check('After 18:00 a task for today gets the next hour', await ev.page.evaluate(() => usualTime(dayKey(today())) + usualTime('2026-12-25')) === '21:0018:00'); await ev.ctx.close();
  });

  // --- Record: plays inside the app
  groups.push(async () => {
    const a = await open(), { page, pane } = a, P = page.locator('#player');
    const yt = () => page.frames().find(f => f.url().startsWith('https://www.youtube.com'));
    check('My notes show on the record', /B1 is the one/.test(await pane.locator('.record').innerText()));
    await pane.locator('.record').scrollIntoViewIfNeeded(); await shot(page, 'today-record');
    await pane.locator('.record').tap(); await page.waitForTimeout(900);
    check('Tapping the record plays it here', a.ctx.pages().length === 1 && await yt().evaluate('now()') === 'aaaaaaaaaaa1');
    check('Its notes show in full, never as HTML', /Play it late/.test(await P.innerText()) && /Deep <b>house<\/b>/.test(await P.innerText()));
    check('A song without a video cannot be tapped', await P.locator('.song').nth(1).isDisabled());
    await shot(page, 'player');
    const born = await yt().evaluate('born');
    await yt().evaluate('end()'); await page.waitForTimeout(300);
    check('The next song follows, skipping what is missing', await yt().evaluate('now()') === 'bbbbbbbbbbb1' && await P.locator('.song').nth(2).getAttribute('aria-current') === 'true');
    const [out] = await Promise.all([page.waitForEvent('popup'), P.locator('.send').tap()]); await page.waitForTimeout(300);
    check('The song can go to YouTube, and pauses here', /watch\?v=bbbbbbbbbbb/.test(out.url()) && await yt().evaluate('now()') === 'bbbbbbbbbbb2', out.url());
    await out.close(); await yt().evaluate("state = 1; tell()"); await page.waitForTimeout(200);
    await P.locator('.down').tap(); await page.waitForTimeout(300);
    await pane.locator('.tile').first().tap();
    await page.locator('#tabs [data-v=money]').tap(); await page.waitForTimeout(300);
    check('It keeps playing on other tabs', await yt().evaluate('born') === born && await yt().evaluate('now()') === 'bbbbbbbbbbb1' && /Second Song/.test(await P.innerText()));
    await shot(page, 'player-small');
    const over = await page.evaluate(() => document.querySelector('#player').getBoundingClientRect().bottom <= document.querySelector('#tabs').getBoundingClientRect().top);
    check('The small player leaves the tabs free', over);
    await P.locator('.toggle').tap(); await page.waitForTimeout(300);
    check('Pause works', await yt().evaluate('now()') === 'bbbbbbbbbbb2' && await P.locator('.toggle').getAttribute('aria-label') === 'Play');
    await P.locator('.bar-text').tap(); await page.waitForTimeout(300);
    check('It opens again without restarting', await yt().evaluate('born') === born && await P.locator('.songs, .song').first().isVisible());
    await P.getByLabel('Stop').tap(); await page.waitForTimeout(200);
    check('Stop removes it', !yt() && await P.isHidden() && await page.evaluate(() => !document.querySelector('#app').inert));
    check('No errors in the player', !a.errors.length, a.errors);
    await a.ctx.close();
    const none = await open({ width: 320, height: 568, prefs: { size: 3 }, data: { record: { ...fake.record, notes: [], tracks: [] } } });
    await none.pane.locator('.record').tap(); await none.page.waitForTimeout(300);
    check('A record with nothing to play still opens', /Example Record/.test(await none.page.locator('#player').innerText()) && !none.errors.length && none.page.frames().length === 1, none.errors);
    await none.ctx.close();
  });

  // --- Filling in what Discogs doesn't know yet
  groups.push(async () => {
    const genre = { id: 5, name: 'My genre', text: false, free: false, options: ['Deep <i>house</i>', 'Dub', 'Techno'] }, notes = { id: 3, name: 'Notes', text: true, free: true, options: [] };
    const a = await open({ data: { record: { ...fake.record, notes: [], missing: [genre, notes] } } }), { page, pane } = a, P = page.locator('#player'), asked = a.net.picked, tags = () => a.writes.filter(w => w.table === 'discogs').map(w => w.body);
    await pane.locator('.record').tap(); await page.waitForTimeout(700);
    check('Both missing fields can be filled in, with their choices', await P.locator('.tag').count() === 2 && (await P.locator('.tag .chip').allInnerTexts()).join('|') === 'Deep <i>house</i>|Dub|Techno' && await P.locator('textarea').count() === 1);
    await P.locator('.chip', { hasText: 'Dub' }).tap(); await P.locator('.chip', { hasText: 'Techno' }).tap(); await page.waitForTimeout(400);
    check('A choice goes to Discogs', JSON.stringify(tags().at(-1)) === JSON.stringify({ folder: 1, release: 1, instance: 77, field: 5, value: 'Techno' }) && await P.locator('.chip[aria-pressed=true]').innerText() === 'Techno', tags());
    await shot(page, 'player-tag');
    await P.locator('textarea').fill('A2 <b>rolls</b>\nwarm-up'); a.net.discogs = 503;
    await P.locator('.down').tap(); await page.waitForTimeout(400);
    check('Making it small saves the note being written', tags().at(-1).field === 3 && tags().at(-1).value === 'A2 <b>rolls</b>\nwarm-up', tags());
    check('and Today shows it', /A2 <b>rolls<\/b>/.test(await pane.locator('.record').innerText()), await pane.locator('.record').innerText());
    await pane.locator('.tile').first().tap(); await page.waitForTimeout(500);
    check('Discogs being away holds up nothing else', wrote(a, 'entries', () => true) && await page.evaluate(() => queue.length === 1 && queue[0].t === 'tag'));
    a.net.discogs = 200; await page.evaluate(() => flush()); await page.waitForTimeout(400);
    check('and it is sent later', await page.evaluate(() => queue.length === 0));
    await page.reload(); await page.waitForTimeout(1200); await pane.locator('.record').tap(); await page.waitForTimeout(500);
    check('It is still filled in after a restart, and can be changed', await P.locator('.chip[aria-pressed=true]').innerText() === 'Techno' && /rolls/.test(await P.locator('textarea').inputValue()) && a.net.picked === asked, [asked, a.net.picked]);
    check('No errors when tagging', !a.errors.length, a.errors);
    await a.ctx.close();

    const s = await open({ width: 320, height: 568, scheme: 'dark', prefs: { size: 3 }, data: { record: { ...fake.record, notes: [fake.record.notes[1]], missing: [{ ...genre, free: true, options: ['Dub', 'A very long genre name that goes on and on and on'] }] } } });
    await s.pane.locator('.record').tap(); await s.page.waitForTimeout(500);
    check('Only the missing field is asked, the notes show', await s.page.locator('#player .tag').count() === 1 && /B1 is the one/.test(await s.page.locator('#player .note').innerText()));
    check('Tagging fits a small screen', await s.page.evaluate(() => [...document.querySelectorAll('#player .more *')].every(n => n.getBoundingClientRect().right <= innerWidth + 1)));
    await s.page.locator('#player .tag').evaluate(n => n.scrollIntoView({ block: 'center' })); await shot(s.page, 'player-tag-small');
    await s.ctx.close();
    const l = await open({ width: 320, height: 568, prefs: { size: 3 }, data: { record: { ...fake.record, title: 'A long example title Averyveryverylongwordindeed', sell: { id: 7, value: 'To list', was: 'Tagged', on: false } } } }), chip = l.page.locator('#player .title .chip');
    const sent = () => l.writes.filter(w => w.table === 'discogs').map(w => w.body);
    await l.pane.locator('.record').tap(); await l.page.waitForTimeout(500); await chip.tap(); await l.page.waitForTimeout(300);
    check('To list goes to Discogs in one tap', JSON.stringify(sent()) === JSON.stringify([{ folder: 1, release: 1, instance: 77, field: 7, value: 'To list' }]) && await chip.getAttribute('aria-pressed') === 'true', sent());
    check('To list fits a small screen', await l.page.evaluate(() => [...document.querySelectorAll('#player .title, #player .title *')].every(n => n.getBoundingClientRect().right <= innerWidth + 1 && n.scrollWidth <= n.clientWidth + 1)));
    await chip.evaluate(n => n.scrollIntoView({ block: 'center' })); await shot(l.page, 'player-to-list');
    await l.page.reload(); await l.page.waitForTimeout(1200); await l.pane.locator('.record').tap(); await l.page.waitForTimeout(500);
    const kept = await chip.getAttribute('aria-pressed'); await chip.tap(); await l.page.waitForTimeout(300);
    check('It stays after a restart, and a second tap puts back what was there', kept === 'true' && sent().at(-1).value === 'Tagged' && await chip.getAttribute('aria-pressed') === 'false' && !l.errors.length, [kept, sent(), l.errors]);
    l.net.discogs = 503; await chip.tap(); await chip.tap(); await chip.tap(); await l.page.waitForTimeout(400);
    check('Quick taps while Discogs is away keep only the last', await l.page.evaluate(() => queue.length === 1 && queue[0].value === 'To list'));
    await l.ctx.close();
    const early = await open({ data: { record: { ...fake.record, missing: undefined } } }); early.d.record = { ...fake.record, missing: [genre] };
    await early.page.evaluate(() => loadExtras()); await early.page.waitForTimeout(300);
    check('A record from before the update is asked for again', await early.page.evaluate(() => X.record.missing?.length) === 1); await early.ctx.close();
    const none = await open({ data: { record: {} } }), once = none.net.picked;
    check('Everything tagged: no record, and no asking again', await none.pane.locator('.record').count() === 0 && await none.page.evaluate(() => loadExtras()).then(() => none.net.picked === once) && !none.errors.length, [once, none.net.picked]);
    await none.ctx.close();
  });

  // --- Nine habits: three by three
  groups.push(async () => {
    const nine = [...fake.habits, { ...fake.habits[0], id: '00000000-0000-4000-8000-000000000009', name: 'Stretch', sort_order: 9 }];
    for (const [name, o] of [['nine', {}], ['nine-small', { width: 320, height: 568, prefs: { size: 3 } }]]) {
      const a = await open({ ...o, data: { habits: nine } });
      const r = await a.pane.locator('.tile-img').evaluateAll(l => l.map(n => { const b = n.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.abs(b.width - b.height) < 1]; }));
      check(`Nine habits are 3 by 3 and square: ${name}`, r.length === 9 && new Set(r.map(x => x[0])).size === 3 && new Set(r.map(x => x[1])).size === 3 && r.every(x => x[2]), r);
      await shot(a.page, name); await a.ctx.close();
    }
  });

  // --- After midnight it is still the evening before, until 4:00
  groups.push(async () => {
    const a = await open({ now: '2026-12-25T00:12:00+01:00' });
    check('After midnight, Today is still the 24th', /24 Dec/.test(await a.pane.locator('.head').innerText()) && await a.pane.locator('.events > div:not(.over):not(.task)').count() === 0, await a.pane.locator('.head').innerText());
    await a.pane.locator('.tile').first().tap(); await a.page.waitForTimeout(400);
    check('and a tick counts for the 24th', wrote(a, 'entries', w => w.body?.date === fake.day(0)));
    await a.ctx.close();
    const m = await open({ now: '2026-12-25T04:00:00+01:00' });
    check('At 4:00 the new day starts', /25 Dec/.test(await m.pane.locator('.head').innerText()));
    await m.ctx.close();
  });

  // --- A change on one day shows on the days next to it
  groups.push(async () => {
    const a = await open(), { page, pane } = a;
    await page.locator('#btn-prev').tap(); await page.waitForTimeout(1200);
    await pane.locator('.tile').nth(4).tap();
    await pane.locator('.tile[aria-label=Gym]').tap();
    await page.locator('#btn-next').tap(); await page.waitForTimeout(1200);
    check('Ticked yesterday: Catch up no longer asks', await pane.locator('.left-habits [aria-label^="Music"]').count() === 0);
    const gym = await pane.locator('.tile[aria-label=Gym]').innerText(), real = await page.evaluate(() => { const h = S.habits.find(x => x.name === 'Gym'); return `${weekCount(h, mondayOf(today()))}/3`; });
    check('Ticked yesterday: the week count follows', gym.includes(real), [gym, real]);
    check('No errors across days', !a.errors.length, a.errors);
    await a.ctx.close();
  });

  // --- Tomorrow's calendar, weather that warns, a calm evening
  groups.push(async () => {
    const more = (...l) => fake.ical.replace('END:VCALENDAR', l.map(([d, t, s], i) => `BEGIN:VEVENT\r\nUID:m${i}\r\nDTSTART${t ? '' : ';VALUE=DATE'}:${fake.day(d).replace(/-/g, '')}${t && 'T' + t}\r\nSUMMARY:${s}\r\nEND:VEVENT\r\n`).join('') + 'END:VCALENDAR');
    const ical = more([1, '', 'Holiday'], [1, '083000', 'Early train'], [1, '120000', 'Lunch'], [3, '180000', 'Concert']);
    const a = await open({ data: { ical, weather: fake.weather({ rain: { [fake.day(0).slice(5) + 'T06:00']: 90, [fake.day(0).slice(5) + 'T17:00']: 80 } }) } }), { page, pane } = a, head = p => p.locator('.head p').innerText();
    check('Rain on the way shows once, with its hour', /rain at 17:00$/.test(await head(pane)), await head(pane));
    await shot(page, 'today-rain');
    check('Today does not show tomorrow\'s events', !/Early train/.test(await pane.innerText()));
    await page.locator('#btn-next').tap(); await page.waitForTimeout(1200);
    check('Tomorrow shows its own events', /Early train[\s\S]*Lunch/.test(await pane.locator('.events').innerText()) && !/Dentist/.test(await pane.innerText()) && !/rain/.test(await head(pane)));
    await shot(page, 'tomorrow');
    for (let i = 0; i < 2; i++) { await page.locator('#btn-next').tap(); await page.waitForTimeout(1200); }
    check('So do the days after', /Concert/.test(await pane.locator('.events').innerText()));
    await page.clock.setFixedTime(new Date('2026-12-24T17:30:00+01:00')); await page.evaluate(() => { current = today(); renderToday(); });
    check('The warning goes once it is past', !/rain/.test(await head(pane)), await head(pane));
    check('No errors with weather and calendar', !a.errors.length, a.errors);
    await a.ctx.close();
    for (const [name, w, want] of [['Dry: no warning', {}, /☁️$/], ['Snow says snow', { rain: { '12-24T15:00': 70 }, snow: true }, /snow at 15:00$/], ['Already raining: no warning', { rain: { '12-24T15:00': 90 }, code: 61 }, /🌧️$/],
      ['Hard frost tonight', { cold: { '12-25T05:00': -6 } }, /−6° tonight$/], ['A light frost says nothing', { cold: { '12-25T05:00': -1 } }, /☁️$/], ['Unlikely rain says nothing', { rain: { '12-24T15:00': 30 } }, /☁️$/]]) {
      const b = await open({ data: { weather: fake.weather(w) } });
      check(name, want.test(await head(b.pane)), await head(b.pane)); await b.ctx.close();
    }
  });
  groups.push(async () => {
    const ev = (d, t, s) => `BEGIN:VEVENT\r\nUID:${s}\r\nDTSTART:${fake.day(d).replace(/-/g, '')}T${t}\r\nSUMMARY:${s}\r\nEND:VEVENT\r\n`;
    const ical = fake.ical.replace('END:VCALENDAR', ev(1, '083000', 'Early train') + ev(0, '233000', 'Late call') + 'END:VCALENDAR');
    const before = await open({ now: '2026-12-24T20:59:00+01:00', data: { ical } });
    check('Before 21:00 money still shows', /a day/.test(await before.pane.locator('.glance').innerText()) && !/train/.test(await before.pane.locator('.glance').innerText())); await before.ctx.close();
    const a = await open({ now: '2026-12-24T21:05:00+01:00', width: 320, height: 568, prefs: { size: 3 }, data: { ical } }), { page, pane } = a, text = await pane.locator('.glance').innerText();
    check('Evening: tomorrow instead of money', /Fri 08:30\s*Early train/.test(text) && !/€/.test(text), text);
    check('Evening: what is still to come today is on the page', /23:30\s*Late call/.test(await pane.locator('.events').innerText()));
    check('Evening: nothing sticks out', !(await sideways(page)).length, await sideways(page));
    await shot(page, 'today-evening');
    await pane.locator('[data-go=tomorrow]').tap(); await page.waitForTimeout(1200);
    check('Tapping it opens tomorrow', await pane.locator('h1').innerText() === 'Tomorrow');
    await a.ctx.close();
    const night = await open({ now: '2026-12-25T01:00:00+01:00', data: { ical } });
    check('After midnight it is still about the morning ahead', /Fri 08:30/.test(await night.pane.locator('.glance').innerText())); await night.ctx.close();
  });

  // --- Repeating tasks. The 24th is a Thursday
  groups.push(async () => {
    const prefs = [fake.repeat('a', { text: 'Feed the cat', time: '10:00', dow: [4] }), fake.repeat('b', { text: 'Sweep <b>up</b>', time: '09:00', dow: [4, 5] }), fake.repeat('c', { text: 'Pay the club', dom: 31 }), fake.repeat('d', { text: 'Empty the bin', dow: [2] })];
    const a = await open({ data: { prefs: [...prefs] } }), { page, pane } = a, names = () => pane.locator('.task .text').allInnerTexts(), missed = () => page.evaluate(() => planned().filter(t => t.day < dayKey(today())).map(t => t.text).join());
    const hold = async (text, item) => { const n = pane.locator('.task', { hasText: text }); await n.evaluate(x => x.scrollIntoView({ block: 'center' })); await page.waitForTimeout(100); const b = await n.boundingBox(); await page.mouse.move(b.x + 80, b.y + 20); await page.mouse.down(); await page.waitForTimeout(600); await page.mouse.up(); await page.locator('.menu-list button', { hasText: item }).tap(); await page.waitForTimeout(300); };
    await page.evaluate(() => { wholeDay = dayKey(today()); renderToday(); });
    check('Repeating tasks are in the day, by time', (await names()).slice(0, 3).join('|') === 'Sweep <b>up</b>|Feed the cat|Call the plumber', await names());
    check('Their time shows', await pane.locator('.task > b').allInnerTexts().then(l => l.slice(0, 2).join()) === '09:00,10:00');
    check('A missed one waits in Planned, once', await missed() === 'Empty the bin,Book train tickets', await missed());
    await shot(page, 'today-repeat');
    await pane.locator('.task', { hasText: 'Feed the cat' }).tap(); await page.waitForTimeout(400);
    check('Ticking saves that day only', wrote(a, 'tasks', w => w.body.id === 'rp-a-2026-12-24' && w.body.done && w.body.day === fake.day(0)) && !wrote(a, 'prefs', () => true));
    await page.evaluate(() => pull()); await page.waitForTimeout(400);
    check('It stays ticked, and is not there twice', (await names()).filter(x => x === 'Feed the cat').length === 1 && await pane.locator('.task.done', { hasText: 'Feed the cat' }).count() === 1);
    await hold('Sweep', 'Skip');
    check('Skip hides it today', !(await names()).join().includes('Sweep'));
    await page.locator('#toast button').tap(); await page.waitForTimeout(200);
    check('Undo brings it back', (await names()).join().includes('Sweep'));
    await hold('Sweep', 'Skip'); await page.evaluate(() => pull()); await page.waitForTimeout(300);
    check('and the next one still comes', !(await names()).join().includes('Sweep') && await page.evaluate(() => tasksOf('2026-12-25').some(t => t.text.startsWith('Sweep')) && tasksOf('2026-12-31').some(t => t.text.startsWith('Sweep'))));
    check('The 31st is the last day of short months', await page.evaluate(() => ['2026-12-31', '2027-01-31', '2027-02-28', '2027-04-30', '2028-02-29'].every(k => repeatsFor(k).some(t => t.text === 'Pay the club')) && !['2026-12-30', '2027-01-30', '2028-02-28'].some(k => repeatsFor(k).some(t => t.text === 'Pay the club'))));

    await hold('Call the plumber', 'Repeat');
    await page.locator('#sheet .seg button', { hasText: 'Weekly' }).tap(); await page.locator('#sheet input[type=time]').fill('18:30'); await page.waitForTimeout(200);
    await shot(page, 'repeat-sheet');
    await page.locator('#sheet .days button[aria-label=Friday]').tap(); await page.locator('#sheet-close').tap(); await page.waitForTimeout(600);
    check('A task can be made to repeat', (await names()).filter(x => x === 'Call the plumber').length === 1 && await page.evaluate(() => ['2026-12-25', '2026-12-31'].every(k => tasksOf(k).filter(t => t.text === 'Call the plumber').length === 1) && !tasksOf('2026-12-26').some(t => t.text === 'Call the plumber')) && /18:30/.test(await pane.locator('.task', { hasText: 'plumber' }).innerText()));
    await hold('Call the plumber', 'Repeat'); await page.locator('#sheet .days button[aria-label=Friday]').tap(); await page.locator('#sheet-close').tap(); await page.waitForTimeout(500);
    await hold('Call the plumber', 'Move to tomorrow');
    check('Moved: today is empty, tomorrow has it', !(await names()).includes('Call the plumber'));
    await page.locator('#btn-next').tap(); await page.waitForTimeout(1200);
    await hold('Call the plumber', 'Repeat');
    await page.locator('#sheet .seg button', { hasText: 'Monthly' }).tap(); await page.locator('#sheet-close').tap(); await page.waitForTimeout(500);
    check('A moved one that gets a new rule is not there twice', await page.evaluate(() => tasksOf('2026-12-24').concat(tasksOf('2026-12-25'), tasksOf('2027-01-25')).filter(t => t.text === 'Call the plumber').length) === 2, await page.evaluate(() => ['2026-12-24', '2026-12-25', '2027-01-25'].map(k => tasksOf(k).filter(t => t.text === 'Call the plumber').length)));
    await hold('Call the plumber', 'Repeat');
    await page.locator('#sheet .seg button', { hasText: 'Never' }).tap(); await page.locator('#sheet-close').tap(); await page.waitForTimeout(500);
    await page.evaluate(() => pull()); await page.waitForTimeout(400);
    check('Never: this one stays, no more come', await page.evaluate(() => tasksOf('2026-12-25').filter(t => t.text === 'Call the plumber').length === 1 && !tasksOf('2027-01-25').length), a.d.prefs);
    check('and keeps its time, now with an event', await page.evaluate(() => timeOf(tasksOf('2026-12-25').find(t => t.text === 'Call the plumber'))) === '18:30' && a.writes.filter(w => w.table === 'google').at(-1)?.body.event?.time === '18:30', a.writes.filter(w => w.table === 'google').map(w => w.body));
    check('No errors with repeating tasks', !a.errors.length, a.errors);
    await a.ctx.close();

    const s = await open({ width: 320, height: 568, prefs: { size: 3 }, scheme: 'dark', data: { prefs } });
    check('Repeating tasks fit a small screen with big text', !(await sideways(s.page)).length, await sideways(s.page));
    await s.pane.locator('.events').evaluate(n => n.scrollIntoView({ block: 'center' })); await shot(s.page, 'repeat-small');
    await s.page.evaluate(() => openRepeat(findTask('rp-b-2026-12-24'))); await s.page.waitForTimeout(600);
    check('Its sheet fits too', await s.page.evaluate(() => [...document.querySelectorAll('#sheet *')].every(n => n.getBoundingClientRect().right <= innerWidth + 1))); await shot(s.page, 'repeat-sheet-small');
    await s.ctx.close();
  });

  // --- Nothing is lost on the way to the database
  groups.push(async () => {
    const a = await open(), { page } = a;
    a.net.down = true;
    const id = await page.evaluate(async () => {
      const tried = () => new Promise(r => setTimeout(r, 200)); // the first try fails, then everything waits
      const row = { id: crypto.randomUUID(), name: 'Walk', color: '#16c26b', section: null, sort_order: 9, archived: false, per_week: null, icon: null, short_label: null };
      commit({ t: 'habit', row }); await tried(); setTick(row, dayKey(today()), true); await tried(); commit({ t: 'habit', row: { ...row, name: 'Long walk' } });
      const item = { id: 'undo', text: 'Undo me', label: null, kind: 'todo', done: false, created_at: 1, done_at: null };
      commit({ t: 'todo', row: item }); commit({ t: 'todoDel', id: item.id }); commit({ t: 'todo', row: item });
      return row.id;
    });
    a.net.down = false;
    await page.evaluate(() => flush()); await page.waitForTimeout(600);
    const at = f => a.writes.findIndex(f), made = at(w => w.table === 'habits' && w.body?.id === id), tick = at(w => w.table === 'entries' && w.body?.habit_id === id);
    check('Offline: a new habit is sent before its ticks, also when renamed', made >= 0 && tick > made && a.writes[made].body.name === 'Long walk', [made, tick]);
    check('Offline: delete then Undo keeps the item', a.writes.filter(w => w.table === 'todos').at(-1)?.method === 'POST');

    // The server ends the session while the phone still thinks it is good.
    const no = status => r => r.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }, body: '{}' });
    await a.ctx.route(/\/rest\/v1\//, r => r.request().method() === 'OPTIONS' ? no(204)(r) : no(401)(r));
    await a.ctx.route(/\/auth\/v1\/token/, r => r.request().method() === 'OPTIONS' ? no(204)(r) : no(400)(r));
    await page.evaluate(() => setTick(S.habits[0], dayKey(today()), true)).catch(() => {}); // the page reloads to sign in
    await page.locator('#gate-email').waitFor({ timeout: 10000 });
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('home.queue.v1')));
    check('Signed out by the server: the last tap waits for the next sign-in', kept.length === 1 && kept[0].t === 'tick', kept);
    await a.ctx.close();
  });

  // --- A new version, and what an old one left behind
  groups.push(async () => {
    const a = await open(), { page } = a;
    await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('home.extras.v1')); delete x.picked; delete x.record.tracks; delete x.record.notes; localStorage.setItem('home.extras.v1', JSON.stringify(x)); });
    await page.reload(); await page.waitForTimeout(900);
    check('A record saved by an old version is loaded again at once', /B1 is the one/.test(await a.pane.locator('.record').innerText()));
    await page.evaluate(() => { localStorage.setItem('home.extras.v1', JSON.stringify({ day: X.day, weather: null, events: [], record: null, at: Date.now() })); });
    await page.reload(); await page.waitForTimeout(900);
    check('A load that was cut off is tried again at once', /Dentist/.test(await a.pane.locator('.events').innerText()) && await a.pane.locator('.record').count() === 1);
    let heads = 0;
    await page.route(u => u.pathname === '/index.html', r => { if (r.request().method() !== 'HEAD') return r.continue(); heads++; return r.fulfill({ headers: { 'Last-Modified': 'Thu, 24 Dec 2026 09:30:00 GMT' }, body: '' }); });
    const wake = async () => { await page.clock.fastForward(21000); await page.evaluate(() => dispatchEvent(new Event('online'))); await page.waitForTimeout(900); };
    await page.evaluate(() => { window.mark = 1; });
    await page.locator('#btn-settings').tap(); await page.waitForTimeout(300); await wake();
    check('A new version waits while something is open', heads > 0 && await page.evaluate(() => window.mark) === 1);
    await page.locator('#sheet-close').tap(); await wake();
    check('then loads by itself', await page.evaluate(() => window.mark) === undefined);
    await page.evaluate(() => { window.mark = 1; }); await wake();
    check('and only once', await page.evaluate(() => window.mark) === 1 && !a.errors.length, a.errors);
    await a.ctx.close();
  });

  // --- Money: payday, savings, categories
  groups.push(async () => {
    const a = await open(), { page } = a, V = page.locator('#view-money'), B = page.locator('#sheet-body');
    const ov = () => a.writes.filter(w => w.table === 'money' && w.body.key === 'overrides').at(-1)?.body.value;
    await page.locator('#tabs [data-v=money]').tap(); await page.waitForTimeout(300);
    await V.getByText('Savings', { exact: true }).tap(); await page.waitForTimeout(200);
    check('Savings: this month in euros', /€1,160\s*kept so far/.test(await V.innerText()), await V.innerText());
    await shot(page, 'savings');
    await V.getByLabel('Previous month').tap(); await page.waitForTimeout(200);
    check('Savings: a finished month in euros', /€1,368\s*kept\n/.test(await V.innerText()) && /Not moved\s*€1,368/.test(await V.innerText()), await V.innerText());
    await page.getByLabel('Money settings').tap(); await page.waitForTimeout(500);
    await shot(page, 'money-settings');
    await B.getByText('Shops and categories').tap(); await page.waitForTimeout(300);
    await B.locator('input').fill('nood'); await page.waitForTimeout(200);
    check('Shops can be searched', await B.locator('.line').count() === 1);
    await shot(page, 'shops');
    await B.locator('.line').tap(); await page.waitForTimeout(300);
    await shot(page, 'shop');
    await B.locator('.chip', { hasText: 'Groceries' }).tap(); await page.waitForTimeout(300);
    check('A shop gets a new category', ov()?.merchant?.['Noodle Bar'] === 'Groceries' && /Groceries/.test(await B.locator('.line').innerText()));
    await page.locator('#toast button').tap(); await page.waitForTimeout(300);
    check('and Undo puts it back', !ov().merchant && /Eating out/.test(await B.locator('.line').innerText()), ov());
    await page.locator('#sheet-close').tap(); await page.waitForTimeout(500);
    await V.getByText('Month', { exact: true }).tap(); await V.getByLabel('Next month').tap(); await page.waitForTimeout(200);
    await V.getByText('Got paid?').tap(); await page.waitForTimeout(500);
    await shot(page, 'got-paid');
    await B.locator('input[type=date]').fill('2026-12-23'); await B.locator('input[type=number]').fill('2600');
    await B.getByText('Start new month').tap(); await page.waitForTimeout(500);
    check('Got paid starts the next month', ov()?.paid?.d === '2026-12-23' && ov().paid.a === 2600 && /January 2027/.test(await V.innerText()) && /€2,600/.test(await V.innerText()), await V.innerText());
    await shot(page, 'new-month');
    await V.getByLabel('Previous month').tap(); await page.waitForTimeout(200);
    check('and December ends the day before', /26 Nov – 22 Dec/.test(await V.innerText()) && /unspent/.test(await V.innerText()));
    const bad = await sideways(page);
    check('Money: nothing sticks out, no errors', !bad.length && !a.errors.length, [bad, a.errors]);
    await a.ctx.close();
    // Bills still to come, on a new month
    const bi = await open({ data: { money: [...fake.money.slice(0, -1), { key: 'rows-2026-12', value: [['2026-12-05', 'Noodle Bar', -48, 'Presentment', '', 'EUR', ''], ['2026-12-23', 'Example Employer', 2500, 'Credit Transfer', '', 'EUR', '']] }] } });
    const bV = bi.page.locator('#view-money'), bB = bi.page.locator('#sheet-body');
    await bi.page.locator('#tabs [data-v=money]').tap(); await bi.page.waitForTimeout(300);
    check('A new month starts with the bills already set aside', /€868/.test(await bV.locator('.donut').innerText()), await bV.locator('.donut').innerText());
    check('Money opens on the month', await bV.getByText('Month', { exact: true }).getAttribute('aria-pressed') === 'true');
    await bV.getByText('30 days', { exact: true }).tap(); await bi.page.waitForTimeout(300);
    const r30 = await bV.innerText();
    check('30 days right after payday: one salary, each bill once', /24 Nov – 23 Dec/.test(r30) && /Earned\s*€2,500\s*Spent\s*€1,180\s*Kept\s*€1,320/.test(r30) && /€820\s*unspent/.test(r30) && !/a day/.test(r30), r30);
    await shot(bi.page, 'money-30-days');
    const wide = await sideways(bi.page);
    check('30 days: nothing sticks out', !wide.length, wide);
    await bV.getByText('Month', { exact: true }).tap(); await bi.page.waitForTimeout(300);
    await bV.locator('.donut path[data-n="Bills due"]').dispatchEvent('click'); await bi.page.waitForTimeout(300);
    check('Bills due lists each one', /Landlord\s*€900/.test(await bV.innerText()) && /Stream Co\s*€12/.test(await bV.innerText()), await bV.innerText());
    await shot(bi.page, 'money-bills');
    await bV.locator('.pay', { hasText: 'Stream Co' }).tap(); await bi.page.waitForTimeout(500);
    await shot(bi.page, 'money-bill');
    await bB.locator('.line', { hasText: 'Regular bill' }).getByText('No', { exact: true }).tap(); await bi.page.waitForTimeout(300);
    const bo = bi.writes.filter(w => w.table === 'money' && w.body.key === 'overrides').at(-1)?.body.value;
    check('A bill can be switched off', bo?.bill?.['Stream Co|Subscriptions'] === false && !/Stream Co\s*€12/.test(await bV.innerText()) && !bi.errors.length, [bo, bi.errors]);
    await bi.ctx.close();

    const tiny = await open({ width: 320, height: 568, scheme: 'dark', prefs: { size: 3, theme: 'system' } });
    await tiny.page.locator('#tabs [data-v=money]').tap(); await tiny.page.waitForTimeout(300);
    await tiny.page.locator('#view-money').getByText('30 days', { exact: true }).tap(); await tiny.page.waitForTimeout(300);
    const cut = await tiny.page.locator('#view-money .seg button').evaluateAll(l => l.filter(b => b.scrollWidth > b.clientWidth).map(b => b.innerText));
    check('30 days fits the smallest screen with the biggest text', !cut.length && !(await sideways(tiny.page)).length && !tiny.errors.length, [cut, tiny.errors]);
    await shot(tiny.page, 'money-30-days-small'); await tiny.ctx.close();

    // Money that only passes through
    const cfg = structuredClone(fake.money[0]); cfg.value.simple = { cats: cfg.value.cats, into: {}, side: ['Sublet'] };
    cfg.value.rules.push({ c: 'Sublet', p: 'Tenant|Energy' });
    const sub = await open({ data: { money: [cfg, ...fake.money.slice(1), { key: 'rows-2026-07', value: [['2026-07-20', 'Energy Co', -300, 'Presentment', '', 'EUR', '']] }, { key: 'rows-2026-13', value: [['2026-12-10', 'Tenant', 80, 'Credit Transfer', '', 'EUR', '']] }] } });
    await sub.page.locator('#tabs [data-v=money]').tap(); await sub.page.waitForTimeout(300);
    const line = sub.page.locator('#view-money .cat', { hasText: 'Sublet' });
    check('A sublet has its own line, with its balance', /\+€80/.test(await line.innerText()) && /−€220/.test(await line.innerText()) && /€2,500/.test(await sub.page.locator('.stats').first().innerText()), await line.innerText());
    await line.tap(); await sub.page.waitForTimeout(200); await line.scrollIntoViewIfNeeded(); await shot(sub.page, 'sublet');
    check('and opens its payments, without errors', /Tenant/.test(await sub.page.locator('#view-money .inside').innerText()) && !sub.errors.length, sub.errors);
    await sub.ctx.close();
    // Lunch that work pays back
    const cfg2 = structuredClone(fake.money[0]); cfg2.value.simple = { cats: { ...cfg2.value.cats, Lunch: { b: 'needs' } }, into: {}, claim: { Lunch: 7.5 } };
    cfg2.value.rules.unshift({ c: 'Lunch', p: 'Diner', wd: 1, min: 7, max: 13 });
    const lu = await open({ data: { money: [cfg2, ...fake.money.slice(1), { key: 'rows-2026-13', value: [['2026-12-10', 'Diner', -12, 'Presentment', '', 'EUR', '']] }] } });
    await lu.page.locator('#tabs [data-v=money]').tap(); await lu.page.waitForTimeout(300);
    const ll = lu.page.locator('#view-money .cat', { hasText: 'Lunch' });
    await ll.tap(); await lu.page.waitForTimeout(200); await ll.scrollIntoViewIfNeeded(); await shot(lu.page, 'lunch');
    check('Lunch says what you can claim', /1 day · claim up to €7\.50/.test(await lu.page.locator('#view-money .claim').innerText()) && !lu.errors.length, lu.errors);
    await lu.ctx.close();
    // One shop, several kinds of purchase
    const mixed = await open({ data: { money: [...fake.money.slice(0, -1), { key: 'rows-2026-12', value: [['2026-12-05', 'Bar Shop', -48], ['2026-12-12', 'Bar Shop', -9], ['2026-12-19', 'Bar Shop', -12]].map(([d, p, v]) => [d, p, v, 'Presentment', '', 'EUR', '']) }] } });
    const mB = mixed.page.locator('#sheet-body'), last = () => mixed.writes.filter(w => w.body.key === 'overrides').at(-1)?.body.value;
    const pick = async c => { await mB.locator('.chip', { hasText: c }).tap(); await mixed.page.waitForTimeout(250); };
    await mixed.page.locator('#tabs [data-v=money]').tap(); await mixed.page.waitForTimeout(300);
    await mixed.page.locator('.pill', { hasText: 'To sort' }).tap(); await mixed.page.waitForTimeout(500);
    await mB.getByText('One by one').tap(); await mixed.page.waitForTimeout(300);
    check('A shop lists its payments, latest first', await mB.locator('.pick').count() === 3 && /19 Dec/.test(await mB.locator('.pick').first().innerText()));
    await mB.locator('.pick').nth(0).tap(); await mB.locator('.pick').nth(1).tap();
    await shot(mixed.page, 'shop-mixed');
    await pick('Eating out');
    check('Only the picked payments change', Object.keys(last().txn).length === 2 && !last().merchant && /Other/.test(await mB.locator('.pick').nth(2).innerText()), last());
    await pick('Groceries');
    check('The usual category leaves those alone', /Eating out/.test(await mB.locator('.pick').nth(0).innerText()) && /Groceries/.test(await mB.locator('.pick').nth(2).innerText()) && await mB.locator('.chip[aria-pressed=true]').innerText() === 'Groceries');
    await shot(mixed.page, 'shop-mixed-done');
    check('No errors with a mixed shop', !mixed.errors.length, mixed.errors);
    await mixed.ctx.close();
    // Uploading a file that overlaps, and a name sorted before
    const up = await open({ data: { money: [{ ...fake.money[0], value: { ...fake.money[0].value, why: { '2025-12-02|PAYPAL *REF 998877|-160': 'Desk, order email' } } }, { key: 'overrides', value: { goal: 0.2, soft: { Fair: 'Groceries' } } }, ...fake.money.slice(2, -1),
      { key: 'rows-2025-12', value: [['2025-12-02', 'PAYPAL *REF 998877', -160, 'Presentment', '', 'EUR', '']] },
      { key: 'rows-2026-12', value: [['2026-12-05', 'Noodle Bar', -48, 'Presentment', '', 'EUR', ''], ['2026-12-10', 'Fair', -35, 'Presentment', '', 'EUR', '']] }] } });
    const uB = up.page.locator('#sheet-body'), uT = async (l, n = 300) => { await l.tap(); await up.page.waitForTimeout(n); }, saved = k => up.writes.filter(w => w.table === 'money' && w.body.key === k).at(-1)?.body.value;
    const csv = rows => ({ name: 'n26.csv', mimeType: 'text/csv', buffer: Buffer.from(['"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)","Original Amount","Original Currency","Exchange Rate"', ...rows.map(([d, p, v]) => `${d},${d},"${p}",,Presentment,,"Main Account",${v},,EUR,1`)].join('\n')) });
    await uT(up.page.locator('#tabs [data-v=money]'));
    check('A name sorted before is not asked about old payments', await up.page.locator('.pill', { hasText: 'To sort' }).count() === 0);
    const file = csv([['2026-12-05', 'Noodle Bar', -48], ['2026-12-10', 'Fair', -35], ['2026-12-21', 'Fair', -9], ['2026-12-22', 'Corner Shop', -20]]);
    await up.page.locator('input[type=file]').setInputFiles(file); await up.page.waitForTimeout(500);
    check('An overlapping file adds only what is new, and says so', /2 new · 2 already here/.test(await up.page.locator('#toast').innerText()) && saved('rows-2026-12').length === 4, await up.page.locator('#toast').innerText());
    await up.page.locator('input[type=file]').setInputFiles(file); await up.page.waitForTimeout(500);
    check('The same file again adds nothing', /Already up to date/.test(await up.page.locator('#toast').innerText()) && saved('rows-2026-12').length === 4);
    await uT(up.page.locator('.pill', { hasText: 'To sort' }), 500);
    check('The next payment from that name asks again, with the last answer ready', /Fair/.test(await uB.innerText()) && /€9\.00/.test(await uB.innerText()) && await uB.locator('.btn.pri').innerText() === 'Groceries', await uB.innerText());
    await shot(up.page, 'sort-again');
    await uT(uB.locator('.chip', { hasText: 'Eating out' }));
    check('The answer is for that payment only', saved('overrides').txn?.['2026-12-21|Fair|-9'] === 'Eating out' && saved('overrides').soft.Fair === 'Groceries', saved('overrides'));
    await uT(uB.getByText(/^Sort \d+ older/));
    check('An older payment shows its year, its name at the bank and what it was', /2 Dec 2025 · PAYPAL \*REF 998877/.test(await uB.innerText()) && /Desk, order email/.test(await uB.innerText()), await uB.innerText());
    await shot(up.page, 'sort-older');
    await uT(up.page.locator('#sheet-close'), 500); await uT(up.page.getByLabel('Money settings'), 500); await uT(uB.getByText('Shops and categories'));
    await uB.locator('input').fill('corner'); await up.page.waitForTimeout(200); await uT(uB.locator('.line'));
    await uB.getByText('Ask each time').scrollIntoViewIfNeeded(); await uT(uB.getByText('Yes', { exact: true }));
    check('Any shop can be asked each time', saved('overrides').ask['Corner Shop'] === '2026-12-22' && saved('overrides').ask.Fair === '2026-12-10', saved('overrides'));
    await shot(up.page, 'shop-ask');
    check('Uploading: nothing sticks out, no errors', !(await sideways(up.page)).length && !up.errors.length, up.errors);
    await up.ctx.close();
    const late = await open({ now: '2026-12-28T10:00:00+01:00' });
    check('On payday, Today asks instead of guessing', /Got paid\?/.test(await late.pane.locator('.glance').innerText()), await late.pane.locator('.glance').innerText());
    await late.ctx.close();
  });

  // --- Looks: small phone, biggest text, dark, nothing there yet
  for (const [name, o] of [['small-big-text', { width: 320, height: 568, prefs: { size: 3, theme: 'system' } }], ['dark', { scheme: 'dark' }], ['computer', { width: 1280, height: 800 }],
    ['empty', { data: { habits: [], entries: [], tasks: [], todos: [], money: [], ical: '' } }]]) groups.push(async () => {
    const a = await open(o);
    await shot(a.page, 'today-' + name);
    const bad = await sideways(a.page);
    check(`Nothing sticks out sideways: ${name}`, !bad.length, bad);
    check(`No errors: ${name}`, !a.errors.length, a.errors);
    await a.ctx.close();
  });

  if (process.argv[3]) groups.splice(0, groups.length, ...groups.filter(g => String(g).includes(process.argv[3])));
  check('There is something to run', groups.length > 0);
  // A few at a time, so a small machine keeps up.
  await Promise.all([1, 2, 3, 4].map(async () => { while (groups.length) await groups.shift()(); }));
  await browser.close(); server.close();
  console.log(`\n${ran - failed} of ${ran} passed. Screenshots: ${OUT}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
