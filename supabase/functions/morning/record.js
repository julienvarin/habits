// The record of the day: one that still misses its genre or its notes, with something to play.
// Plain functions, with the network passed in, so tools/verify can run them.

const plain = (s = '') => ` ${s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

// The tracklist, each with its YouTube video when a title matches; videos that match nothing come after.
export function songs(rel) {
  const videos = (rel.videos || []).map(v => ({ yt: (v.uri || '').match(/(?:[?&]v=|youtu\.be\/)([\w-]{11})/)?.[1] || '', title: v.title || '', used: false })).filter(v => v.yt);
  const tracks = (rel.tracklist || []).filter(t => (t.type_ || 'track') === 'track').map(t => ({ pos: t.position || '', title: t.title || 'Untitled', yt: '' }));
  // Longest titles first, so "Dub" can't take the video of "Dub Two".
  for (const t of [...tracks].sort((a, b) => b.title.length - a.title.length)) {
    if (plain(t.title).trim().length < 2) continue;
    const v = videos.find(v => !v.used && plain(v.title).includes(plain(t.title)));
    if (v) { v.used = true; t.yt = v.yt; }
  }
  return [...tracks, ...videos.filter(v => !v.used).map(v => ({ pos: '', title: v.title, yt: v.yt }))];
}

const SALE = /\b(sale|sell|selling)\b/i;
// The owner's own "for sale" field, if there is one, as a switch; with more than two choices it stays a list.
// Only a mark in the collection: nothing is ever put on the market from here.
export function forSale(fields) {
  const f = fields.find(f => SALE.test(f.name));
  if (!f) return null;
  const o = f.options || [], no = o.find(v => /^(no|not|non|nein|n|false|keep|keeping)\b/i.test(v)) || '', yes = o.filter(v => v !== no);
  return yes.length > 1 ? { ...f, kind: 'list' } : { ...f, kind: 'switch', on: yes[0] || 'Yes', off: no };
}

// The two fields worth filling in, whatever the owner called them exactly.
export function wanted(fields) {
  const grading = f => /condition/i.test(f.name);
  const notes = fields.find(f => /^notes?$/i.test(f.name.trim())) || fields.find(f => /note|comment/i.test(f.name) && !grading(f));
  const genre = fields.find(f => /genre|style/i.test(f.name)) || fields.find(f => f.type === 'dropdown' && !grading(f) && f !== notes && !SALE.test(f.name));
  return [genre && { ...genre, kind: 'genre' }, notes && { ...notes, kind: 'notes' }].filter(Boolean);
}
const valueOf = (item, id) => ((item.notes || []).find(n => n.field_id === id)?.value || '').trim();

// What can be picked: the field's own list, or else what is already used on other records.
function choices(field, items) {
  if (field.options?.length) return field.options;
  const n = new Map();
  for (const it of items) { const v = valueOf(it, field.id); if (v && v.length <= 30) n.set(v, (n.get(v) || 0) + 1); }
  return [...n].filter(([, c]) => c > 1 || field.kind === 'genre').sort((a, b) => b[1] - a[1]).slice(0, 12).map(([v]) => v);
}

// The same seed always deals the same order.
function dealer(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return list => { const l = [...list]; for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
}

// get(path) reads Discogs; gone(id) says whether a video can't be played. Returns {} when there is nothing left to tag.
export async function pickRecord({ get, gone, mine, seed, until = Infinity }) {
  const page = n => get(`${mine}/folders/0/releases?per_page=100&sort=added&sort_order=asc&page=${n}`);
  const [first, { fields }] = await Promise.all([page(1), get(`${mine}/fields`)]);
  const want = wanted(fields), sale = forSale(fields), deal = dealer(seed), seen = [];
  if (!want.length) return {};
  for (const n of deal(Array.from({ length: first.pagination.pages || 1 }, (_, i) => i + 1))) {
    const items = (n === 1 ? first : await page(n)).releases;
    seen.push(...items);
    for (const item of deal(items.filter(it => want.some(f => !valueOf(it, f.id))))) {
      if (Date.now() > until) throw new Error('No playable record found in time');
      const rel = item.basic_information, tracks = songs(await get(`/releases/${Number(rel.id)}`));
      await Promise.all(tracks.filter(t => t.yt).map(async t => { if (await gone(t.yt)) t.yt = ''; }));
      if (!tracks.some(t => t.yt)) continue;
      const others = fields.filter(f => valueOf(item, f.id) && !/condition/i.test(f.name) && ![...want, sale].some(w => w && w.id === f.id));
      return {
        artist: rel.artists.map(a => a.name.replace(/\s*\(\d+\)$/, '')).join(', '),
        title: rel.title,
        cover: rel.cover_image || rel.thumb || '',
        url: `https://www.discogs.com/release/${Number(rel.id)}`,
        notes: others.map(f => ({ name: f.name, value: valueOf(item, f.id), text: false })),
        // The empty ones first: those are what this record was picked for.
        fields: want.map(f => ({ id: f.id, name: f.name, value: valueOf(item, f.id), text: f.kind === 'notes', free: f.type !== 'dropdown', options: choices(f, seen) })).sort((a, b) => !!a.value - !!b.value)
          .concat(sale ? [{ id: sale.id, name: sale.name, value: valueOf(item, sale.id), text: false, free: false, options: sale.options || [], ...(sale.kind === 'switch' ? { on: sale.on, off: sale.off } : {}) }] : []),
        at: { folder: item.folder_id, release: rel.id, instance: item.instance_id },
        tracks: tracks.filter(t => t.pos || t.yt),
      };
    }
  }
  return {};
}

// Writes one field of one record, then reads it back: Discogs must really have it.
// Returns an HTTP status: 4xx means it will never work, 503 means try again later.
export async function tagRecord({ call, mine, body }) {
  const id = n => Number.isSafeInteger(n) && n > 0;
  const { folder, release, instance, field, value } = body || {};
  if (![folder, release, instance, field].every(id) || typeof value !== 'string' || value.length > 2000) return 400;
  const path = `${mine}/folders/${folder}/releases/${release}/instances/${instance}/fields/${field}`;
  const same = v => (v || '').replace(/\r\n/g, '\n').trim();
  const bad = r => r.status === 429 || r.status >= 500 ? 503 : 422;
  for (const inQuery of [false, true]) { // either place, depending on who you ask
    const res = await call(inQuery ? `${path}?value=${encodeURIComponent(value)}` : path, { method: 'POST', body: JSON.stringify({ value }) });
    if (!res.ok) { if (bad(res) === 503 || inQuery) return bad(res); continue; }
    const now = await call(`${mine}/releases/${release}`, {});
    if (!now.ok) return bad(now);
    const it = (await now.json()).releases.find(r => r.instance_id === instance);
    if (it && same(valueOf(it, field)) === same(value)) return 200;
  }
  return 422;
}
