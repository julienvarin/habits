// Private things for Today, fetched server-side so their keys never reach the website.
//
//   GET /functions/v1/morning?source=ical                    calendar
//   GET /functions/v1/morning?source=record&seed=20261224    record of the day
//   POST /functions/v1/morning?source=tag                    fill in a field of that record on Discogs
//
//   POST /functions/v1/morning?source=event                  a planned task becomes, changes or leaves as an event
//
// Callers must be signed in as an allowed user (see is_owner() in schema.sql).
//
// Secrets (set by the deploy workflow from the GitHub secrets, see README):
//   ICAL_URL         Google Calendar "Secret address in iCal format"
//   DISCOGS_USERNAME, DISCOGS_TOKEN  whose collection to pick from. The token can change
//                    the account, so it must never reach the website.
//   GOOGLE_CALENDAR_ID  the calendar to write to: for your main one, your Google address
//   GOOGLE_SERVICE_ACCOUNT  the whole JSON key of a Google service account that calendar is shared with
//   ALLOWED_ORIGINS  optional, comma-separated, e.g. "https://julienvarin.github.io"

import { isOwner } from '../_shared/owner.ts';
import { googleToken, saveEvent } from './calendar.js';
import { pickRecord, tagRecord } from './record.js';

const USER_AGENT = 'habits-morning (github.com/julienvarin/habits)';

function corsHeaders(req: Request): Record<string, string> {
  const allowed = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin  = req.headers.get('Origin') || '';
  const allow   = !allowed.length ? '*' : allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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

// The owner's Discogs collection. The token stays here: it can change the account.
function discogs() {
  const user = Deno.env.get('DISCOGS_USERNAME'), token = Deno.env.get('DISCOGS_TOKEN');
  if (!user || !token) return null;
  const call = (path: string, init: RequestInit = {}) => fetch('https://api.discogs.com' + path, {
    ...init,
    headers: { Authorization: `Discogs token=${token}`, 'User-Agent': USER_AGENT, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    signal: AbortSignal.timeout(10000),
  });
  return { call, mine: `/users/${encodeURIComponent(user)}/collection` };
}

// Removed, private, or not allowed outside YouTube. Any other trouble: assume it plays.
async function gone(id: string): Promise<boolean> {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`, { signal: AbortSignal.timeout(5000) });
    await r.body?.cancel();
    return [400, 401, 403, 404].includes(r.status);
  } catch { return false; }
}

async function handleRecord(req: Request, params: URLSearchParams): Promise<Response> {
  const d = discogs(), seed = params.get('seed') || '';
  if (!d) return json(req, { error: 'not_configured' }, 404);
  if (!/^\d{1,10}$/.test(seed)) return json(req, { error: 'invalid seed' }, 400);
  const get = async (path: string) => {
    const resp = await d.call(path);
    if (!resp.ok) throw new Error(`Discogs HTTP ${resp.status}`);
    return resp.json();
  };
  return json(req, await pickRecord({ get, gone, mine: d.mine, seed: Number(seed), until: Date.now() + 25000 }));
}

async function handleTag(req: Request): Promise<Response> {
  const d = discogs();
  if (!d) return json(req, { error: 'not_configured' }, 404);
  const status = await tagRecord({ call: d.call, mine: d.mine, body: await req.json().catch(() => null) });
  return json(req, { ok: status === 200 }, status);
}

async function handleEvent(req: Request): Promise<Response> {
  const id = Deno.env.get('GOOGLE_CALENDAR_ID'), key = Deno.env.get('GOOGLE_SERVICE_ACCOUNT');
  if (!id || !key) return json(req, { error: 'not_configured' }, 422);
  let token = '';
  try { token = await googleToken({ account: JSON.parse(key), fetch }); } catch (e) {
    const s = (e as { status?: number }).status;
    console.error((e as Error).message);
    // A refused or broken key won't work next time either; anything else is worth another try.
    return json(req, { error: 'Google sign-in' }, (s && s < 500 && s !== 429) || e instanceof SyntaxError || (e as Error).name === 'DataError' ? 422 : 503);
  }
  const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id.trim())}/events`;
  const call = async (path: string, init: RequestInit) => {
    const r = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok && r.status !== 404 && r.status !== 410) console.error(`Calendar ${init.method}: HTTP ${r.status}`);
    return r;
  };
  const status = await saveEvent({ call, body: await req.json().catch(() => null) });
  return json(req, { ok: status === 200 }, status);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  const params = new URL(req.url).searchParams;
  try {
    if (!(await isOwner(req))) return json(req, { error: 'Not signed in' }, 401);
    if (req.method === 'POST') {
      switch (params.get('source')) {
        case 'tag':      return await handleTag(req);
        case 'event':    return await handleEvent(req);
        default:         return json(req, { error: 'unknown source' }, 400);
      }
    }
    switch (params.get('source')) {
      case 'ical':       return await handleIcal(req);
      case 'record':     return await handleRecord(req, params);
      default:           return json(req, { error: 'unknown source' }, 400);
    }
  } catch (e) {
    return json(req, { error: (e as Error).message }, 500);
  }
});
