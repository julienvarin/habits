// Invented data for tools/verify/run.js. Never put real habits data, payments or names here.
// "Now" is fixed: Thursday 24 December 2026, 10:00 in Berlin.
const NOW = '2026-12-24T10:00:00+01:00';
const day = n => { const d = new Date('2026-12-24T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const habits = ['Morning health', 'Shoulder exercises', 'Gym', 'Read', 'Music practice', 'Brush teeth', 'No phone', 'Bed on time']
  .map((name, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, name, color: '#16c26b', section: null, sort_order: i, archived: false, per_week: name === 'Gym' ? 3 : null, icon: null, short_label: null }));
const entries = [];
habits.forEach((h, i) => { for (let n = -20; n < 0; n++) if ((n * 7 + i * 3) % 5 !== 0) entries.push({ habit_id: h.id, date: day(n) }); });

const task = (id, d, text, position, done = false) => ({ id, day: day(d), text, done, done_at: done ? NOW : null, position });
const tasks = [
  task('t1', 0, 'Call the plumber', 0), task('t2', 0, 'Send the invoice', 1), task('t3', 0, 'Pick up the parcel', 2),
  task('t4', -1, 'Book train tickets', 0), task('t5', 1, 'Water the plants', 0),
];
const todo = (id, text, label, done = false) => ({ id, text, label, kind: 'todo', done, created_at: Date.parse(NOW) - 864e5, done_at: done ? Date.parse(NOW) : null });
const todos = [todo('l1', 'Fix the lamp', 'Home'), todo('l2', 'Buy paint', 'Home'), todo('l3', 'Look up museums', null)];

const row = (d, p, a, type = 'Presentment') => [d, p, a, type, '', 'EUR', ''];
const money = [
  { key: 'config', value: { payday: 26, cats: { Rent: { b: 'needs' }, Groceries: { b: 'needs' }, 'Eating out': { b: 'wants' }, Subscriptions: { b: 'wants' }, Other: { b: 'wants' }, 'Friends & family': { b: 'wants' } },
    rules: [{ c: 'Salary', p: 'Example Employer' }, { c: 'Rent', p: 'Example Landlord' }, { c: 'Groceries', p: 'Corner Shop' }, { c: 'Eating out', p: 'Noodle Bar' }, { c: 'Subscriptions', p: 'Stream Co' }],
    groups: { Home: ['Rent'], Food: ['Groceries', 'Eating out'], Fun: ['Subscriptions'] } } },
  { key: 'overrides', value: { goal: 0.2 } },
  ...['08', '09', '10', '11'].map(m => ({ key: `rows-2026-${m}`, value: [row(`2026-${m}-26`, 'Example Employer', 2500, 'Credit Transfer'), row(`2026-${m}-27`, 'Example Landlord', -900), row(`2026-${m}-28`, 'Corner Shop', -220), row(`2026-${m}-28`, 'Stream Co', -12)] })),
  { key: 'rows-2026-12', value: [row('2026-12-05', 'Noodle Bar', -48), row('2026-12-22', 'Corner Shop', -160)] },
];

const ical = ['BEGIN:VCALENDAR',
  ...[['080000', 'Stand-up'], ['143000', 'Dentist'], ['190000', 'Dinner with friends']].flatMap(([t, s], i) => ['BEGIN:VEVENT', `UID:e${i}`, `DTSTART;TZID=Europe/Berlin:20261224T${t}`, `SUMMARY:${s}`, 'END:VEVENT']),
  'END:VCALENDAR'].join('\r\n');

const record = { artist: 'Example Artist', title: 'Example Record', cover: '', url: 'https://www.discogs.com/release/1',
  at: { folder: 1, release: 1, instance: 77 }, notes: [], fields: [{ id: 5, name: 'Genre', value: 'Deep <b>house</b>', text: false, free: false, options: ['Deep <b>house</b>', 'Dub', 'Techno'] }, { id: 3, name: 'Notes', value: 'B1 is the one\nPlay it late', text: true, free: true, options: [] }],
  tracks: [{ pos: 'A1', title: 'First Song', yt: 'aaaaaaaaaaa' }, { pos: 'A2', title: 'Not Online', yt: '' }, { pos: 'B1', title: 'Second Song', yt: 'bbbbbbbbbbb' }] };
// Stands in for YouTube's player: same messages, no sound.
const youtube = `<body style="margin:0;background:#345"><script>
  let id = location.pathname.split('/').pop(), state = 1; const tell = () => parent.postMessage(JSON.stringify({ event: 'infoDelivery', info: { playerState: state, id } }), '*');
  addEventListener('message', e => { const d = JSON.parse(e.data);
    if (d.func === 'loadVideoById') { id = d.args[0]; state = 1; } if (d.func === 'pauseVideo') state = 2; if (d.func === 'playVideo') state = 1; document.title = id; tell(); });
  window.end = () => { state = 0; tell(); }; window.now = () => id + state; window.born = Math.random();
</script>`;

// Dry all day; tests pass their own rain and cold.
const weather = ({ rain = {}, cold = {}, code = 3, snow = false } = {}) => {
  const time = [0, 1].flatMap(n => Array.from({ length: 24 }, (_, h) => `${day(n)}T${String(h).padStart(2, '0')}:00`)), at = (o, t, d) => o[t.slice(5)] ?? d;
  return { current: { time: `${day(0)}T10:00`, temperature_2m: 4, weather_code: code, is_day: 1 },
    hourly: { time, temperature_2m: time.map(t => at(cold, t, 4)), precipitation: time.map(t => at(rain, t, 0) ? 1 : 0), precipitation_probability: time.map(t => at(rain, t, 0)), weather_code: time.map(() => snow ? 73 : 61) } };
};
const repeat = (id, v) => ({ key: 'repeat:' + id, value: JSON.stringify({ from: day(-20), ...v }) });

module.exports = { weather, repeat, record, youtube, NOW, day, habits, entries, tasks, todos, money, ical };
