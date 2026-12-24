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

// One record from the owner's Discogs collection; the same seed gives the same record.
async function handleRecord(req: Request, params: URLSearchParams): Promise<Response> {
  const user = Deno.env.get('DISCOGS_USERNAME'), token = Deno.env.get('DISCOGS_TOKEN');
  if (!user || !token) return json(req, { error: 'not_configured' }, 404);
  const seed = params.get('seed') || '';
  if (!/^\d{1,10}$/.test(seed)) return json(req, { error: 'invalid seed' }, 400);
  const page = async (n: number) => {
    const resp = await fetch(`https://api.discogs.com/users/${encodeURIComponent(user)}/collection/folders/0/releases?per_page=1&sort=added&sort_order=asc&page=${n}`, {
      headers: { Authorization: `Discogs token=${token}`, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) throw new Error(`Discogs HTTP ${resp.status}`);
    return resp.json();
  };
  const total = (await page(1)).pagination.items;
  if (!total) return json(req, {});
  const rel = (await page(Number(seed) % total + 1)).releases[0].basic_information;
  return json(req, {
    artist: rel.artists.map((a: { name: string }) => a.name.replace(/\s*\(\d+\)$/, '')).join(', '),
    title: rel.title,
    cover: rel.cover_image || rel.thumb || '',
    url: `https://www.discogs.com/release/${Number(rel.id)}`,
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
