'use strict';
/* The few outside things on Today: weather, calendar, record of the day.
 * Each is cached for the day and simply absent when it can't load. */

const X = Object.assign({ day: '', weather: null, warn: null, events: [], ahead: {}, record: null, at: 0 }, store.get('home.extras.v1', {}));
const getJSON = async (url, opts, ms = 12000) => { const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

// WMO weather codes → icon.
const sky = (c, day) => c === 0 ? (day ? '☀️' : '🌙') : c <= 2 ? (day ? '🌤️' : '☁️') : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 57 ? '🌦️' : c <= 67 ? '🌧️' : c <= 77 ? '❄️' : c <= 82 ? '🌧️' : c <= 86 ? '🌨️' : '⛈️';
const city = () => localStorage.getItem('habits.weatherCity') || 'Berlin';
async function loadWeather() {
  const g = await getJSON('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(city()));
  const p = g.results && g.results[0];
  if (!p) throw new Error('City not found');
  const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&timezone=auto&forecast_days=2&current=temperature_2m,weather_code,is_day&hourly=temperature_2m,weather_code,precipitation,precipitation_probability`);
  X.weather = `${Math.round(w.current.temperature_2m)}° ${sky(w.current.weather_code, w.current.is_day)}`;
  X.warn = weatherWarning(w);
}
// Only what changes plans: rain or snow on the way today, or a hard frost tonight. { until, text }, or null.
function weatherWarning({ current: c, hourly: h }) {
  if (!h || !c.time) return null;
  const day = c.time.slice(0, 10), next = h.time.findIndex(t => t > c.time);
  if (next < 0) return null;
  if (c.weather_code < 51) { // not already coming down
    const i = h.time.findIndex((t, i) => i >= next && t.slice(0, 10) === day && t.slice(11) >= '07:00' && h.precipitation_probability[i] >= 60 && h.precipitation[i] >= 0.2);
    if (i >= 0) return { until: h.time[i], text: `${[71, 73, 75, 77, 85, 86].includes(h.weather_code[i]) ? 'snow' : 'rain'} at ${h.time[i].slice(11)}` };
  }
  const end = dayKey(addDays(fromKey(day), 1)) + 'T08:00', night = h.temperature_2m.filter((_, i) => i >= next && h.time[i] >= day + 'T20:00' && h.time[i] <= end);
  const low = Math.round(Math.min(...night));
  return low <= -3 && low <= c.temperature_2m - 5 ? { until: end, text: `${low}° tonight`.replace('-', '−') } : null;
}
function warningNow() { const n = new Date(); return X.warn && X.warn.until > `${dayKey(n)}T${pad(n.getHours())}:${pad(n.getMinutes())}` ? X.warn.text : ''; }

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
    if (/^habits[0-9a-f]+@/.test((get('UID')[0] || {}).v)) continue; // our own: already there as a task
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
  if (!r.ok) { X.ahead = { ...X.ahead, [dayKey(today())]: X.events }; return; } // no calendar set up
  const ical = await r.text(), days = Array.from({ length: 8 }, (_, n) => addDays(today(), n)); // today and a week ahead
  X.ahead = Object.fromEntries(days.map(d => [dayKey(d), eventsOn(ical, d)]));
  X.events = X.ahead[dayKey(today())];
}

/* ---------- Record of the day (Discogs, through the `morning` function) ---------- */
let picking = null; // it can take a while: never ask twice at once
const loadRecord = () => picking = picking || pickRecord().finally(() => { picking = null; });
async function pickRecord() {
  const d = today(), k = dayKey(d);
  if (X.picked === k) return;
  const seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  const r = await getJSON(`${window.SUPABASE_URL}/functions/v1/morning?source=record&seed=${seed}`, { headers: await auth.headers() }, 40000); // it may have to try a few
  if (k !== X.day) return;
  X.record = r.title ? r : null; // none: everything is tagged
  if (!r.title || r.missing) X.picked = k; // else the function is still the old one: ask again next time
}

async function loadExtras(force) {
  const day = dayKey(today());
  if (X.day !== day) Object.assign(X, { day, warn: null, events: X.ahead[day] || [], record: null, at: 0 });
  const old = X.picked !== day || !X.ahead[day]; // cut off last time, or saved by an older version
  if (!force && !old && Date.now() - X.at < 15 * 60e3) return;
  X.at = Date.now();
  const quick = [loadWeather(), loadCalendar()], record = loadRecord();
  record.catch(() => {});
  await Promise.allSettled(quick); // these don't wait for the record
  store.set('home.extras.v1', X);
  if (view === 'today') refresh();
  const done = await Promise.allSettled([...quick, record]);
  if (done.some(r => r.status === 'rejected')) X.at = 0; // offline, or the page was closed: try again next time
  store.set('home.extras.v1', X);
  if (view === 'today') refresh();
}
