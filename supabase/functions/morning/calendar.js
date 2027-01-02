// A planned task as an event in Google Calendar. Plain JavaScript, so `verify` can run it too.
//
// Google is asked as a service account: a robot with its own address, which can only
// touch calendars shared with it. Its key never leaves the function.

const TOKEN = 'https://oauth2.googleapis.com/token';
const b64 = v => btoa(typeof v === 'string' ? String.fromCharCode(...new TextEncoder().encode(v)) : String.fromCharCode(...new Uint8Array(v))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Google takes our own event ids, in 0-9 and a-v. The same task always gives the same one, so sending twice is safe.
export const eventId = id => 'habits' + [...new TextEncoder().encode(id)].map(b => b.toString(16).padStart(2, '0')).join('');

export async function googleToken({ account, fetch, now = Date.now() }) {
  const at = Math.floor(now / 1000), pem = account.private_key.replace(/-----[^-]+-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64(JSON.stringify({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/calendar.events', aud: TOKEN, iat: at, exp: at + 3600 }));
  const jwt = head + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head)));
  const r = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw Object.assign(new Error('Google sign-in: HTTP ' + r.status), { status: r.status });
  return (await r.json()).access_token;
}

// { id, event: { text, day, time, tz } }, or event null to remove it. Checked, because it comes from the browser.
function read(body) {
  const { id, event: e } = body || {};
  if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) return null;
  if (e === null) return { id, event: null };
  if (!e || typeof e.text !== 'string' || !e.text.trim() || e.text.length > 1000 || !/^\d{4}-\d\d-\d\d$/.test(e.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(e.time) || !/^[\w+/-]{1,60}$/.test(e.tz)) return null;
  const start = new Date(`${e.day}T${e.time}:00Z`);
  if (isNaN(start) || start.toISOString().slice(0, 10) !== e.day) return null;
  const local = d => ({ dateTime: d.toISOString().slice(0, 19), timeZone: e.tz });
  return { id, event: { summary: e.text, start: local(start), end: local(new Date(+start + 36e5)), status: 'confirmed' } };
}

// call(path, init) asks Google about the calendar's events. Gives the status for the browser:
// 200 saved, 400 makes no sense, 422 refused for good, 503 try again later.
export async function saveEvent({ call, body }) {
  const x = read(body);
  if (!x) return 400;
  const id = eventId(x.id), send = (path, method, b) => call(path, { method, ...(b ? { body: JSON.stringify(b) } : {}) });
  let r;
  if (!x.event) {
    r = await send('/' + id, 'DELETE');
    if ([404, 410].includes(r.status)) return 200; // gone already
  } else {
    // PATCH keeps what was added by hand in Google: a place, notes, a colour. It also brings back a removed one.
    r = await send('/' + id, 'PATCH', x.event);
    if (r.status === 404) r = await send('', 'POST', { id, ...x.event });
  }
  if (r.ok) return 200;
  const busy = r.status === 429 || r.status >= 500 || (r.status === 403 && /rateLimit|quota/i.test(await r.text().catch(() => '')));
  return busy ? 503 : 422;
}
