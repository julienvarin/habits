// Opens the real app in a phone-sized browser with an invented backend, uses it
// like a person would, and tries to break it. Nothing reaches the real database.
//   node tools/verify/run.js [folder for screenshots]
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
  s.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
});

let failed = 0, ran = 0;
const check = (name, ok, got) => { ran++; if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got) + ')'}`); };

{
  // Everything written to config.js is public, so only these two may be.
  const yml = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  const names = [...yml.matchAll(/window\.(\w+)\s*=/g)].map(m => m[1]).sort();
  check('The website gets no private key', names.join() === 'SUPABASE_ANON_KEY,SUPABASE_URL', names);
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const home = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();

  async function open({ width = 393, height = 852, scheme = 'light', prefs = {}, data = {}, now = fake.NOW } = {}) {
    const d = { ...structuredClone({ habits: fake.habits, entries: fake.entries, tasks: fake.tasks, todos: fake.todos, money: fake.money, ical: fake.ical }), ...data };
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, colorScheme: scheme, timezoneId: 'Europe/Berlin', locale: 'en-GB', serviceWorkers: 'block' });
    const net = { down: false }, writes = [], errors = [];
    const json = (r, body, status = 200) => r.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    await ctx.route(u => !u.href.startsWith(home), async r => {
      const q = r.request(), u = new URL(q.url());
      if (net.down) return r.abort('internetdisconnected');
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
      if (u.searchParams.get('source') === 'record') return json(r, { artist: 'Example Artist', title: 'Example Record', cover: '', url: 'https://www.discogs.com/release/1' });
      if (u.pathname.endsWith('/functions/v1/morning')) return r.fulfill({ status: 200, contentType: 'text/calendar', headers: { 'Access-Control-Allow-Origin': '*' }, body: d.ical });
      if (u.hostname.startsWith('geocoding')) return json(r, { results: [{ latitude: 52.5, longitude: 13.4 }] });
      if (u.hostname.includes('open-meteo')) return json(r, { current: { temperature_2m: 4, weather_code: 3, is_day: 1 } });
      const m = u.pathname.match(/\/rest\/v1\/(\w+)/);
      if (!m) return r.abort();
      const table = m[1];
      if (q.method() === 'GET') return json(r, +u.searchParams.get('offset') ? [] : d[table] || []);
      const body = q.postDataJSON();
      writes.push({ table, method: q.method(), body, query: u.search });
      const rows = d[table] = d[table] || [];
      if (q.method() === 'POST') {
        const same = x => table === 'entries' ? x.habit_id === body.habit_id && x.date === body.date : table === 'money' ? x.key === body.key : x.id === body.id;
        const i = rows.findIndex(same);
        if (i < 0) rows.push(body); else rows[i] = { ...rows[i], ...body };
        d[table] = d[table].filter(x => !x.deleted);
      } else if (table === 'entries') d.entries = rows.filter(x => !(u.search.includes(x.habit_id) && u.search.includes(x.date)));
      return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    await ctx.route(home + 'config.js', r => r.fulfill({ contentType: 'text/javascript', body: "window.SUPABASE_URL='https://fake.supabase.co';window.SUPABASE_ANON_KEY='fake';" }));
    await ctx.addInitScript(([p]) => {
      if (localStorage.getItem('habits.session')) return;
      localStorage.setItem('habits.session', JSON.stringify({ access_token: 'fake', refresh_token: 'fake', expires_at: 4e9, email: 'someone@example.com' }));
      localStorage.setItem('home.prefs', JSON.stringify(p));
    }, [prefs]);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.install({ time: new Date(now) });
    await page.goto(home);
    await page.waitForSelector('.pane:nth-child(2) .tile, .pane:nth-child(2) .add');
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
    check('Today shows the tasks', await pane.locator('.task').count() === 3);
    check('Calendar shows', (await pane.locator('.events').innerText()).includes('Dentist'));

    check('Record of the day shows', (await pane.locator('.record').innerText()).includes('Example Record'));

    await pane.locator('.tile').nth(3).tap();
    await page.waitForTimeout(400);
    check('Ticking a habit saves it for today', wrote(a, 'entries', w => w.body?.date === fake.day(0) && w.body.habit_id === fake.habits[3].id));
    await pane.locator('.tile').nth(3).tap();
    await page.waitForTimeout(400);
    check('Tapping again removes the tick', wrote(a, 'entries', w => w.method === 'DELETE'));

    const add = pane.locator('.add input');
    await add.fill('<b>odd & "quoted"</b>'); await add.press('Enter');
    await page.waitForTimeout(400);
    check('A new task is saved', wrote(a, 'tasks', w => w.body.text === '<b>odd & "quoted"</b>' && w.body.day === fake.day(0)));
    check('Text is never read as HTML', await pane.locator('.task b').count() === 0);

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
    check('Glance skips what is over and shows what is next', /14:30\s*Dentist/.test(await text()) && !/Stand-up/.test(await text()), await text());
    check('Glance shows money per day', /€165\s*a day/.test(await text()), await text());
    await pane.locator('[data-go=events]').tap(); await page.waitForTimeout(900);
    check('Tapping the event shows the calendar', await pane.locator('.events').evaluate(n => { const r = n.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight - 80; }));
    await page.locator('#btn-next').tap(); await page.waitForTimeout(1200);
    check('Other days have no glance', await page.locator('.pane:not([inert]) .glance').count() === 0);
    await page.locator('#btn-today').tap(); await page.waitForTimeout(1200);
    await page.locator('.pane:not([inert]) [data-go=money]').tap(); await page.waitForTimeout(300);
    check('Tapping money opens Money', await page.locator('#view-money').isVisible() && /€165 a day/.test(await page.locator('#view-money').innerText()));
    check('No errors at a glance', !a.errors.length, a.errors);
    await a.ctx.close();

    const long = await open({ width: 320, height: 568, data: { ical: fake.ical.replace('Dentist', 'A very long appointment name <i>that</i> keeps going and going') } });
    const badly = await sideways(long.page);
    check('A long event name is cut, money stays visible', !badly.length && await long.pane.locator('[data-go=money]').evaluate(n => n.getBoundingClientRect().right <= innerWidth) && await long.pane.locator('.glance i').count() === 0, badly);
    check('A long event name does not cover its time', await long.pane.locator('[data-go=events] b').evaluate(b => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= b.nextElementSibling.getBoundingClientRect().left));
    await shot(long.page, 'today-long-event');
    await long.ctx.close();
    const allDay = fake.ical.replace('END:VCALENDAR', 'BEGIN:VEVENT\r\nUID:run\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261225\r\nSUMMARY:Easy run\r\nEND:VEVENT\r\nEND:VCALENDAR');
    const run = await open({ data: { ical: allDay } });
    check('A timed event comes before an all-day one', /14:30/.test(await run.pane.locator('.glance').innerText()));
    await run.ctx.close();
    const rest = await open({ now: '2026-12-24T20:00:00+01:00', data: { ical: allDay } });
    check('With no timed event left, the all-day one shows', /Easy run/.test(await rest.pane.locator('.glance').innerText()), await rest.pane.locator('.glance').innerText());
    await shot(rest.page, 'today-all-day');
    await rest.ctx.close();
    const late = await open({ now: '2026-12-24T22:00:00+01:00' });
    check('Evening: finished events leave the glance', await late.pane.locator('[data-go=events]').count() === 0);
    await late.ctx.close();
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
    await page.locator('.pill', { hasText: 'Home' }).tap();
    await page.locator('.item .sun').first().tap(); await page.waitForTimeout(400);
    check('The sun sends a list item to Today', wrote(a, 'tasks', w => w.body.id === 'td-l1' && w.body.day === fake.day(0)));
    await shot(page, 'lists');
    await page.locator('#tabs [data-v=money]').tap(); await page.waitForTimeout(500);
    check('Money shows what is left', /left to spend/.test(await page.locator('#view-money').innerText()));
    await shot(page, 'money');
    check('No errors on Lists and Money', !a.errors.length, a.errors);
    await a.ctx.close();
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

  await Promise.all(groups.map(g => g()));
  await browser.close(); server.close();
  console.log(`\n${ran - failed} of ${ran} passed. Screenshots: ${OUT}`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
