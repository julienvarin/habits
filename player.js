'use strict';
/* Record of the day, played inside the app through YouTube's own player.
 * It is steered with messages, so no script from YouTube runs on this page. */

const YT = 'https://www.youtube.com';
const playerEl = $('#player');
const P = { rec: null, at: -1, on: false, frame: null, hello: 0 };
const PLAY = svg('<path d="M7 4.5v15l12-7.5z"/>'), PAUSE = svg('<path d="M8 5v14M16 5v14"/>');

// "Notes" is the free text; other fields (a genre, a tag) are short.
const noteText = r => (r.notes || []).filter(n => /^notes?$/i.test(n.name)).map(n => n.value).join('\n').trim();
const noteTags = r => (r.notes || []).filter(n => !/^notes?$/i.test(n.name)).map(n => n.value);
function recordHTML(r) {
  const note = noteText(r) || noteTags(r).join(' · ');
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
function stopPlayer() {
  clearInterval(P.hello);
  Object.assign(P, { rec: null, at: -1, on: false, frame: null, state: undefined });
  shape(''); playerEl.replaceChildren();
}
// Down to a small bar while it plays; gone if nothing is.
function foldPlayer() { if (P.on) { shape('mini'); playerEl.scrollTop = 0; } else stopPlayer(); }
function openPlayer(r) {
  if (P.rec && P.rec.url === r.url) { shape('full'); return; }
  stopPlayer();
  P.rec = { ...r, tracks: r.tracks || [] };
  const note = noteText(r), tags = noteTags(r), first = P.rec.tracks.findIndex(t => t.yt);
  playerEl.replaceChildren(
    el('div', { class: 'strip' },
      el('button', { class: 'round down', 'aria-label': 'Make small', html: svg('<path d="M5 9l7 7 7-7"/>'), onclick: () => { haptic(); foldPlayer(); } }),
      el('button', { class: 'bar-text', 'aria-label': 'Open the record', onclick: () => shape('full') }),
      first >= 0 && el('button', { class: 'pill send', onclick: () => { haptic(); inYouTube(); } }, 'YouTube app'),
      el('button', { class: 'round toggle', onclick: () => { haptic(); say(P.on ? 'pauseVideo' : 'playVideo'); } }),
      el('button', { class: 'round', 'aria-label': 'Stop', html: ICON.x, onclick: () => { haptic(); stopPlayer(); } })),
    el('div', { class: 'screen', hidden: first < 0 }),
    el('div', { class: 'more' },
      el('div', { class: 'title' }, el('h2', null, r.title), el('p', null, r.artist)),
      (note || tags.length > 0) && el('div', { class: 'card' }, tags.length > 0 && el('div', { class: 'chips' }, tags.map(t => el('span', { class: 'chip' }, t))), note && el('p', { class: 'note' }, note)),
      P.rec.tracks.length > 0 && el('div', { class: 'card items' }, P.rec.tracks.map((t, i) => el('button', { class: 'song', disabled: !t.yt, onclick: () => { haptic(); playAt(i); } }, el('small', null, t.pos), el('span', null, t.title)))),
      el('a', { class: 'btn wide out', href: r.url, target: '_blank', rel: 'noopener' }, 'Discogs')));
  shape('full'); playerEl.scrollTop = 0;
  if (first >= 0) playAt(first); else drawPlayer();
  $('.down', playerEl).focus({ preventScroll: true });
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && playerEl.classList.contains('full')) foldPlayer(); });
