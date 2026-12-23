'use strict';
/* The few outside things on Today: weather, calendar, record of the day.
 * Each is cached for the day and simply absent when it can't load. */

const X = Object.assign({ day: '', weather: null, events: [], record: null, at: 0 }, store.get('home.extras.v1', {}));
const getJSON = async (url, opts) => { const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

// WMO weather codes → icon.
const sky = (c, day) => c === 0 ? (day ? '☀️' : '🌙') : c <= 2 ? (day ? '🌤️' : '☁️') : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 57 ? '🌦️' : c <= 67 ? '🌧️' : c <= 77 ? '❄️' : c <= 82 ? '🌧️' : c <= 86 ? '🌨️' : '⛈️';
const city = () => localStorage.getItem('habits.weatherCity') || 'Berlin';
async function loadWeather() {
  const g = await getJSON('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(city()));
  const p = g.results && g.results[0];
  if (!p) throw new Error('City not found');
  const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&timezone=auto&forecast_days=1&current=temperature_2m,weather_code,is_day`);
  X.weather = `${Math.round(w.current.temperature_2m)}° ${sky(w.current.weather_code, w.current.is_day)}`;
}

/* ---------- Calendar (iCal through the `morning` function) ---------- */
const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
// Does a repeating event that starts on `start` fall on `day`?
function repeatsOn(rule, start, day) {
  const r = Object.fromEntries(rule.split(';').map(p => p.split('=')));
  const n = diffDays(day, start), every = +r.INTERVAL || 1;
  if (n < 0) return false;
  if (r.UNTIL && dayKey(day).replace(/-/g, '') > r.UNTIL.slice(0, 8)) return false;
  const months = (day.getFullYear() - start.getFullYear()) * 12 + day.getMonth() - start.getMonth();
  const by = (r.BYDAY || '').split(',').filter(Boolean);
  let nth = null; // how many occurrences came before this one, for COUNT
  if (r.FREQ === 'DAILY') { if (n % every) return false; nth = n / every; }
  else if (r.FREQ === 'WEEKLY') {
    const weeks = Math.round(diffDays(mondayOf(day), mondayOf(start)) / 7), days = by.length ? by : [DOW[start.getDay()]];
    if (weeks % every || !days.includes(DOW[day.getDay()])) return false;
    const pos = d => (d.getDay() + 6) % 7, idx = days.map(x => (DOW.indexOf(x) + 6) % 7);
    nth = weeks / every * days.length + idx.filter(i => i < pos(day)).length - idx.filter(i => i < pos(start)).length;
  } else if (r.FREQ === 'MONTHLY') {
    if (months % every) return false;
    if (by.length) {
      const m = by[0].match(/^(-?\d+)?(\w\w)$/), last = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
      if (!m || DOW[day.getDay()] !== m[2]) return false;
      const k = +m[1] || +r.BYSETPOS;
      if (k > 0 && Math.ceil(day.getDate() / 7) !== k) return false;
      if (k < 0 && Math.ceil((last - day.getDate() + 1) / 7) !== -k) return false;
    } else if (day.getDate() !== (+r.BYMONTHDAY || start.getDate())) return false;
    nth = months / every;
  } else if (r.FREQ === 'YEARLY') {
    if (months % (12 * every) || day.getDate() !== start.getDate()) return false;
    nth = months / 12 / every;
  } else return false;
  return !r.COUNT || nth < +r.COUNT;
}
function eventsOn(ical, day) {
  const key = dayKey(day), out = [], moved = new Set();
  const blocks = ical.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1).map(b => {
    const all = name => [...b.matchAll(new RegExp(`^${name}((?:;[^:\\r\\n]*)?):([^\\r\\n]*)`, 'gm'))].map(m => ({ p: m[1], v: m[2].trim() }));
    return name => all(name);
  });
  const parse = x => {
    const d = x.v.replace(/\D/g, ''), Y = +d.slice(0, 4), M = +d.slice(4, 6) - 1, D = +d.slice(6, 8);
    if (d.length < 12) return { date: new Date(Y, M, D), allDay: true };
    const h = +d.slice(8, 10), m = +d.slice(10, 12);
    return { date: x.v.endsWith('Z') ? new Date(Date.UTC(Y, M, D, h, m)) : new Date(Y, M, D, h, m), allDay: false };
  };
  const at0 = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  // Single occurrences that were moved or edited replace the one from the series.
  blocks.forEach(get => { const rid = get('RECURRENCE-ID')[0], uid = get('UID')[0]; if (rid && uid) moved.add(uid.v + '|' + dayKey(parse(rid).date)); });
  for (const get of blocks) {
    const ds = get('DTSTART')[0];
    if (!ds || (get('STATUS')[0] || {}).v === 'CANCELLED') continue;
    const s = parse(ds), de = get('DTEND')[0], rule = get('RRULE')[0], start = at0(s.date);
    const title = ((get('SUMMARY')[0] || {}).v || 'Busy').replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ');
    let on;
    if (rule) {
      on = repeatsOn(rule.v, start, day) && !get('EXDATE').some(x => x.v.split(',').some(v => dayKey(parse({ v }).date) === key))
        && !moved.has((get('UID')[0] || {}).v + '|' + key);
    } else if (s.allDay && de) on = day >= start && day < parse(de).date;
    else on = dayKey(start) === key;
    if (on) out.push({ title, time: s.allDay ? '' : `${pad(s.date.getHours())}:${pad(s.date.getMinutes())}` });
  }
  return out.sort((a, b) => a.time.localeCompare(b.time));
}
async function loadCalendar() {
  const r = await fetch(`${window.SUPABASE_URL}/functions/v1/morning?source=ical`, { headers: await auth.headers(), signal: AbortSignal.timeout(20000) });
  if (r.ok) X.events = eventsOn(await r.text(), today());
}

/* ---------- Record of the day (Discogs collection) ---------- */
async function loadRecord() {
  const user = window.DISCOGS_USERNAME, token = window.DISCOGS_TOKEN;
  if (X.record || !user || !token || /^REPLACE_ME/.test(user + token)) return;
  const url = `https://api.discogs.com/users/${encodeURIComponent(user)}/collection/folders/0/releases?per_page=1&sort=added&sort_order=asc&page=`;
  const headers = { Authorization: `Discogs token=${token}` };
  const total = (await getJSON(url + 1, { headers })).pagination.items;
  if (!total) return;
  const d = today(), seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  const rel = (await getJSON(url + (seed % total + 1), { headers })).releases[0].basic_information;
  X.record = { artist: rel.artists.map(a => a.name.replace(/\s*\(\d+\)$/, '')).join(', '), title: rel.title, cover: rel.cover_image || rel.thumb || '', url: 'https://www.discogs.com/release/' + rel.id };
}

async function loadExtras(force) {
  const day = dayKey(today());
  if (X.day !== day) Object.assign(X, { day, events: [], record: null, at: 0 });
  if (!force && Date.now() - X.at < 15 * 60e3) return;
  X.at = Date.now();
  await Promise.allSettled([loadWeather(), loadCalendar(), loadRecord()]);
  store.set('home.extras.v1', X);
  if (view === 'today') refresh();
}
