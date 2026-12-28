'use strict';
/* Record of the day, played inside the app through YouTube's own player.
 * It is steered with messages, so no script from YouTube runs on this page. */

const YT = 'https://www.youtube.com';
const playerEl = $('#player');
const P = { rec: null, at: -1, on: false, frame: null, hello: 0 };
const PLAY = svg('<path d="M7 4.5v15l12-7.5z"/>'), PAUSE = svg('<path d="M8 5v14M16 5v14"/>');

// "Notes" is the free text; other fields (a genre, a tag) are short.
const isText = n => n.text ?? /^notes?$/i.test(n.name);
const noteText = r => r.notes.filter(isText).map(n => n.value).join('\n').trim();
const noteTags = r => r.notes.filter(n => !isText(n)).map(n => n.value);
// With what was filled in here today.
const tagged = r => ({ ...r, notes: [...(r.notes || []), ...(r.missing || []).filter(f => f.value)] });
function recordHTML(r) {
  const all = tagged(r), note = noteText(all) || noteTags(all).join(' · ');
  return `<button class="card record" data-go="record"><img src="${esc(r.cover)}" alt=""><span><b>${esc(r.title)}</b>${esc(r.artist)}${note ? `<em>${esc(note)}</em>` : ''}</span>${(r.tracks || []).some(t => t.yt) ? PLAY : ''}</button>`;
}

const say = (func, args = []) => P.frame && P.frame.contentWindow && P.frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), YT);
function playAt(i) {
  const t = P.rec.tracks[i];
  P.at = i; P.time = 0;
  if (P.frame) say('loadVideoById', [t.yt]);
  else {
    P.frame = el('iframe', { title: 'YouTube', allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin',
      src: `${YT}/embed/${encodeURIComponent(t.yt)}?enablejsapi=1&playsinline=1&rel=0&autoplay=1&origin=${encodeURIComponent(location.origin)}` });
    $('.screen', playerEl).replaceChildren(P.frame);
    // It only reports back once it has been greeted, and it may not be listening yet.
    clearInterval(P.hello);
    P.hello = setInterval(() => { if (P.frame) P.frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), YT); say('addEventListener', ['onError']); }, 400);
  }
  drawPlayer();
}
// iPhones pause an embedded video when the screen locks; the YouTube app (with Premium) doesn't.
function inYouTube() {
  const t = P.rec.tracks[P.at], at = Math.floor(P.time || 0);
  say('pauseVideo');
  const link = `www.youtube.com/watch?v=${encodeURIComponent(t.yt)}${at > 5 ? `&t=${at}s` : ''}`;
  if (/iPhone|iPad/.test(navigator.userAgent)) location.href = 'youtube://' + link; else window.open(`https://${link}`);
}
function nextSong() {
  const i = P.rec.tracks.findIndex((t, n) => n > P.at && t.yt);
  if (i >= 0) playAt(i); else { P.on = false; drawPlayer(); }
}
addEventListener('message', e => {
  if (e.origin !== YT || !P.frame || e.source !== P.frame.contentWindow) return;
  let d;
  try { d = JSON.parse(e.data); } catch { return; }
  clearInterval(P.hello);
  if (d.info && typeof d.info.currentTime === 'number') P.time = d.info.currentTime;
  if (d.event === 'onError') { nextSong(); return; } // removed, or not allowed outside YouTube
  const s = d.event === 'onStateChange' ? d.info : d.info && d.info.playerState;
  if (typeof s !== 'number' || s === P.state) return;
  P.state = s;
  if (s === 0) nextSong();
  else if (P.on !== (s === 1 || s === 3)) { P.on = !P.on; drawPlayer(); }
});

function drawPlayer() {
  if (!P.rec) return;
  const t = P.rec.tracks[P.at];
  $('.bar-text', playerEl).replaceChildren(el('b', null, t ? t.title : P.rec.title), el('small', null, P.rec.artist));
  const b = $('.toggle', playerEl);
  b.innerHTML = P.on ? PAUSE : PLAY; b.setAttribute('aria-label', P.on ? 'Pause' : 'Play');
  $$('.song', playerEl).forEach((n, i) => { if (i === P.at) n.setAttribute('aria-current', 'true'); else n.removeAttribute('aria-current'); });
}
function shape(name) {
  const full = name === 'full';
  playerEl.hidden = !name;
  playerEl.classList.toggle('full', full); playerEl.classList.toggle('mini', name === 'mini');
  document.body.classList.toggle('has-player', name === 'mini');
  $('#app').inert = full;
}
// What Discogs doesn't know yet: pick or write it while listening. `r` is the record itself, so it stays filled in.
function missingCard(r, f) {
  const save = v => {
    if (v === (f.value || '')) return;
    f.value = v;
    if (r === X.record) store.set('home.extras.v1', X);
    commit({ t: 'tag', id: `${r.at.instance}-${f.id}`, at: r.at, field: f.id, value: v });
    refresh();
  };
  const input = f.free && el('textarea', { rows: 1, 'aria-label': f.name, placeholder: 'Write', autocapitalize: 'sentences', maxlength: 2000, oninput: () => fit(), onchange: () => { save(input.value.trim()); mark(); } });
  const fit = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 'px'; };
  const chips = f.options.map(o => el('button', { class: 'chip', onclick: () => { haptic(); save(o); if (input) { input.value = o; fit(); } mark(); } }, o));
  const mark = () => chips.forEach((c, i) => c.setAttribute('aria-pressed', String(f.options[i] === f.value)));
  if (input) input.value = f.value || '';
  mark();
  return el('div', { class: 'card tag' }, el('h2', null, f.name), chips.length > 0 && el('div', { class: 'chips' }, chips), input);
}
// One tap marks the record as one to sell; another puts back what was there.
function sellChip(r) {
  const s = r.sell, b = el('button', { class: 'chip', 'aria-pressed': String(s.on), onclick: () => {
    haptic();
    s.on = !s.on; b.setAttribute('aria-pressed', String(s.on));
    if (r === X.record) store.set('home.extras.v1', X);
    commit({ t: 'tag', id: `${r.at.instance}-${s.id}`, at: r.at, field: s.id, value: s.on ? s.value : s.was });
  } }, s.value);
  return b;
}
// Leaving a text field is what saves it.
const leaveField = () => { if (playerEl.contains(document.activeElement)) document.activeElement.blur(); };
function stopPlayer() {
  leaveField();
  clearInterval(P.hello);
  Object.assign(P, { rec: null, at: -1, on: false, frame: null, state: undefined });
  shape(''); playerEl.replaceChildren();
}
// Down to a small bar while it plays; gone if nothing is.
function foldPlayer() { leaveField(); if (P.on) { shape('mini'); playerEl.scrollTop = 0; } else stopPlayer(); }
function openPlayer(r) {
  if (P.rec && P.rec.url === r.url) { shape('full'); return; }
  stopPlayer();
  P.rec = { ...r, tracks: r.tracks || [] };
  const known = { notes: r.notes || [] }, note = noteText(known), tags = noteTags(known), first = P.rec.tracks.findIndex(t => t.yt);
  playerEl.replaceChildren(
    el('div', { class: 'strip' },
      el('button', { class: 'round down', 'aria-label': 'Make small', html: svg('<path d="M5 9l7 7 7-7"/>'), onclick: () => { haptic(); foldPlayer(); } }),
      el('button', { class: 'bar-text', 'aria-label': 'Open the record', onclick: () => shape('full') }),
      first >= 0 && el('button', { class: 'pill send', onclick: () => { haptic(); inYouTube(); } }, 'YouTube app'),
      el('button', { class: 'round toggle', onclick: () => { haptic(); say(P.on ? 'pauseVideo' : 'playVideo'); } }),
      el('button', { class: 'round', 'aria-label': 'Stop', html: ICON.x, onclick: () => { haptic(); stopPlayer(); } })),
    el('div', { class: 'screen', hidden: first < 0 }),
    el('div', { class: 'more' },
      el('div', { class: 'title' }, el('div', null, el('h2', null, r.title), el('p', null, r.artist)), r.sell && sellChip(r)),
      (r.missing || []).map(f => missingCard(r, f)),
      (note || tags.length > 0) && el('div', { class: 'card' }, tags.length > 0 && el('div', { class: 'chips' }, tags.map(t => el('span', { class: 'chip' }, t))), note && el('p', { class: 'note' }, note)),
      P.rec.tracks.length > 0 && el('div', { class: 'card items' }, P.rec.tracks.map((t, i) => el('button', { class: 'song', disabled: !t.yt, onclick: () => { haptic(); playAt(i); } }, el('small', null, t.pos), el('span', null, t.title)))),
      el('a', { class: 'btn wide out', href: r.url, target: '_blank', rel: 'noopener' }, 'Discogs')));
  shape('full'); playerEl.scrollTop = 0;
  if (first >= 0) playAt(first); else drawPlayer();
  $('.down', playerEl).focus({ preventScroll: true });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && playerEl.classList.contains('full')) foldPlayer(); });
