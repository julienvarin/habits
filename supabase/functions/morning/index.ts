// Private things for Today, fetched server-side so their keys never reach the website.
//
//   GET /functions/v1/morning?source=ical                    calendar
//   GET /functions/v1/morning?source=record&seed=20261224    record of the day
//
// Callers must be signed in as an allowed user (see is_owner() in schema.sql).
//
// Secrets (set by the deploy workflow from the GitHub secrets, see README):
//   ICAL_URL         Google Calendar "Secret address in iCal format"
//   DISCOGS_USERNAME, DISCOGS_TOKEN  whose collection to pick from. The token can change
//                    the account, so it must never reach the website.
//   ALLOWED_ORIGINS  optional, comma-separated, e.g. "https://julienvarin.github.io"

import { isOwner } from '../_shared/owner.ts';

const USER_AGENT = 'habits-morning (github.com/julienvarin/habits)';

function corsHeaders(req: Request): Record<string, string> {
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin  = req.headers.get('Origin') || '';
  const allow   = !allowed.length ? '*' : allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Vary': 'Origin',
  };
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });
}

async function handleIcal(req: Request): Promise<Response> {
  const url = Deno.env.get('ICAL_URL');
  if (!url) return json(req, { error: 'not_configured' }, 404);
  const resp = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!resp.ok) return json(req, { error: `Calendar HTTP ${resp.status}` }, 502);
  const text = await resp.text();
  if (!/BEGIN:VCALENDAR/i.test(text)) return json(req, { error: 'Calendar response is not an iCal feed' }, 502);
  return new Response(text, {
    headers: { ...corsHeaders(req), 'Content-Type': 'text/calendar; charset=utf-8' },
  });
}

type Item = { basic_information: { id: number; title: string; cover_image?: string; thumb?: string; artists: { name: string }[] }; notes?: { field_id: number; value: string }[] };
type Release = { tracklist?: { position?: string; title?: string; type_?: string }[]; videos?: { uri?: string; title?: string }[] };

const plain = (s = '') => ` ${s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

// The tracklist, each with its YouTube video when a title matches; videos that match nothing come after.
function songs(rel: Release) {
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

// One record from the owner's Discogs collection, with something to play and the owner's
// notes; the same seed gives the same record.
async function handleRecord(req: Request, params: URLSearchParams): Promise<Response> {
  const user = Deno.env.get('DISCOGS_USERNAME'), token = Deno.env.get('DISCOGS_TOKEN');
  if (!user || !token) return json(req, { error: 'not_configured' }, 404);
  const seed = params.get('seed') || '';
  if (!/^\d{1,10}$/.test(seed)) return json(req, { error: 'invalid seed' }, 400);
  const get = async (path: string) => {
    const resp = await fetch('https://api.discogs.com' + path, {
      headers: { Authorization: `Discogs token=${token}`, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) throw new Error(`Discogs HTTP ${resp.status}`);
    return resp.json();
  };
  const mine = `/users/${encodeURIComponent(user)}/collection`;
  const page = (n: number) => get(`${mine}/folders/0/releases?per_page=1&sort=added&sort_order=asc&page=${n}`);
  const [first, fields] = await Promise.all([page(1), get(`${mine}/fields`).catch(() => ({ fields: [] }))]);
  const total = first.pagination.items;
  if (!total) return json(req, {});

  // Some records have nothing to play: try a few more before settling for the first one.
  let item: Item | null = null, list: ReturnType<typeof songs> = [];
  for (let i = 0; i < 4; i++) {
    try {
      const it: Item = (await page((Number(seed) + i * 7919) % total + 1)).releases[0];
      const s = songs(await get(`/releases/${Number(it.basic_information.id)}`));
      if (!item || s.some(t => t.yt)) { item = it; list = s; }
    } catch (e) { if (i === 3 && !item) throw e; }
    if (list.some(t => t.yt)) break;
  }
  const rel = item!.basic_information;
  const name = (id: number) => fields.fields.find((f: { id: number; name: string }) => f.id === id)?.name || '';
  return json(req, {
    artist: rel.artists.map(a => a.name.replace(/\s*\(\d+\)$/, '')).join(', '),
    title: rel.title,
    cover: rel.cover_image || rel.thumb || '',
    url: `https://www.discogs.com/release/${Number(rel.id)}`,
    notes: (item!.notes || []).filter(n => n.value && !/condition/i.test(name(n.field_id))).map(n => ({ name: name(n.field_id), value: n.value })),
    tracks: list,
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  const params = new URL(req.url).searchParams;
  try {
    if (!(await isOwner(req))) return json(req, { error: 'Not signed in' }, 401);
    switch (params.get('source')) {
      case 'ical':       return await handleIcal(req);
      case 'record':     return await handleRecord(req, params);
      default:           return json(req, { error: 'unknown source' }, 400);
    }
  } catch (e) {
    return json(req, { error: (e as Error).message }, 500);
  }
});
