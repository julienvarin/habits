'use strict';
/* Start-up, tabs and settings. */

function show(v) {
  if (typing()) document.activeElement.blur();
  view = v;
  for (const k of Object.keys(views)) $('#view-' + k).hidden = k !== v;
  $('#top').hidden = v !== 'today';
  $$('#tabs button').forEach(b => { if (b.dataset.v === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  justDone.clear();
  if (v === 'lists') { list = PLANNED; removing = false; }
  views[v].render();
}
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; haptic(); if (b.dataset.v === 'today' && view === 'today') goToday(); else show(b.dataset.v); });

/* ---------- Evening reminder (Web Push) ---------- */
let reminder = 'off';
const pushOK = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function readReminder() {
  if (!pushOK) { reminder = 'no'; return; }
  const reg = await navigator.serviceWorker.getRegistration();
  reminder = reg && await reg.pushManager.getSubscription() ? 'on' : 'off';
}
async function toggleReminder() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await db.deletePushSubscription(sub.endpoint);
    await sub.unsubscribe();
  } else {
    if (await Notification.requestPermission() !== 'granted') throw new Error('Allow notifications in your phone settings first');
    const r = await fetch(window.SUPABASE_URL + '/functions/v1/reminder?action=public-key');
    if (!r.ok) throw new Error("Couldn't turn it on");
    const b64 = (await r.json()).publicKey.replace(/-/g, '+').replace(/_/g, '/');
    const key = Uint8Array.from(atob(b64 + '='.repeat((4 - b64.length % 4) % 4)), c => c.charCodeAt(0));
    const s = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
    await db.savePushSubscription({ endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth });
  }
  await readReminder();
}

/* ---------- Settings ---------- */
function openSettings() {
  const set = patch => { Object.assign(prefs, patch); applyPrefs(); sheetRefresh(); };
  openSheet('Settings', () => [
    el('div', { class: 'card rows' },
      el('div', { class: 'line' }, 'Look', segmented([['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], prefs.theme, theme => set({ theme }))),
      el('div', { class: 'line' }, 'Text size', el('div', { class: 'num' },
        el('button', { 'aria-label': 'Smaller', disabled: prefs.size === 0, onclick: () => set({ size: prefs.size - 1 }) }, '−'),
        el('b', null, prefs.size + 1),
        el('button', { 'aria-label': 'Bigger', disabled: prefs.size === SIZES.length - 1, onclick: () => set({ size: prefs.size + 1 }) }, '+'))),
      reminder !== 'no' && el('div', { class: 'line' }, 'Reminder at 23:00', el('button', { class: 'switch', role: 'switch', 'aria-checked': String(reminder === 'on'), 'aria-label': 'Reminder at 23:00', onclick: async e => {
        e.currentTarget.disabled = true; haptic();
        try { await toggleReminder(); } catch (err) { toast(err.message); }
        sheetRefresh();
      } })),
      el('label', { class: 'line' }, 'City', el('input', { value: city(), autocomplete: 'off', onchange: e => { const v = e.target.value.trim(); if (v) { localStorage.setItem('habits.weatherCity', v); loadExtras(true); } } }))),
    el('div', { class: 'card rows' },
      el('div', { class: 'line' }, auth.email() || 'Signed in', el('span', { class: 'mut' }, queue.length ? 'Not synced yet' : 'Synced'))),
    el('button', { class: 'btn wide', onclick: signOut }, 'Sign out'),
  ]);
}
async function signOut() {
  await flush();
  if (queue.length) { toast("Go online first, so nothing is lost"); return; }
  [CACHE, QUEUE, MONEY, 'home.draft', 'home.extras.v1'].forEach(k => localStorage.removeItem(k));
  await auth.signOut();
  location.reload();
}
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-habits').addEventListener('click', openHabits);

/* ---------- Native feel ---------- */
for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', e => e.preventDefault());

/* ---------- Start ---------- */
const cached = store.get(CACHE, null);
if (cached) setState(cached);
setMoney(store.get(MONEY, []));
show('today');
// The phone can keep the app open for days: when a newer one is online, load it.
async function update() {
  try {
    const r = await fetch('index.html', { method: 'HEAD', cache: 'no-store' }), at = r.ok && r.headers.get('Last-Modified');
    if (!at || Date.parse(at) <= Date.parse(document.lastModified) || sessionStorage.getItem('home.version') === at) return;
    if (typing() || P.rec || document.body.classList.contains('sheet-open') || $('.menu-layer')) return; // next time
    sessionStorage.setItem('home.version', at); // once per version, whatever happens
    location.reload();
  } catch { /* offline */ }
}
let shownDay = dayKey(today()), lastPull = 0;
function wake() {
  // A new day since last time: come back to it.
  if (shownDay !== dayKey(today())) { shownDay = dayKey(today()); current = today(); refresh(); }
  if (Date.now() - lastPull > 20e3) { lastPull = Date.now(); update(); pull(); loadMoney(); loadExtras(); } else flush();
}
wake();
readReminder().catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
addEventListener('online', wake);
setInterval(() => { if (document.visibilityState === 'visible') { if (shownDay !== dayKey(today())) wake(); else { flush(); if (view === 'today') drawGlance(); } } }, 30e3);
