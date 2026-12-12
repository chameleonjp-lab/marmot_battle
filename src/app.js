import { Match } from './battle/match.js';
import { Opponent } from './battle/opponent.js';
import { Pointers } from './input/paws.js';
import { landscape } from './view/meadow.js';
import { Arena, loadAssets } from './view/marmots.js';
import { messages, languages, initialLanguage, go } from './ui/messages.js';
import { pawCueLayout } from './ui/paw-cues.js';
import { Audio } from './ui/audio.js';

const $ = (id) => document.getElementById(id);
function saved(key) {
  try {
    return localStorage.getItem('marmot.' + key);
  } catch {
    return null;
  }
}
function save(key, value) {
  try {
    localStorage.setItem('marmot.' + key, value);
  } catch {}
}
let lang = initialLanguage(saved('language'), navigator.languages);
const audio = new Audio(saved('sound') !== 'off');
const labels = () => messages[lang];
const ids = new Pointers();
let mode = 'home',
  round = -1,
  match = null,
  opponent = null,
  arena = null,
  generation = 0;
let origin = performance.now(),
  entered = origin,
  raw = [],
  seen = 0,
  needs = [],
  held = new Map(),
  renderBlockedSince = null;
let suspendedScene = null;
let sceneFailure = false,
  contextLost = false,
  pageSuspended = false;
const prepareWakeups=new Set();
function wakePrepare(){
  for(const wake of prepareWakeups)wake();
  prepareWakeups.clear();
}
function nextPreparation(){
  generation++;
  wakePrepare(); // Abandon old waits when Home, Retry, or a new Start wins.
  return generation;
}
function change(modeName) {
  lastDraw = -Infinity;
  mode = modeName;
  entered = performance.now();
  if (renderBlockedSince !== null) renderBlockedSince = entered;
  $('game').dataset.mode = modeName;
  present();
}
function setVisible(id, show) {
  $(id).hidden = !show;
}
function button(word, act, primary = false) {
  const b = document.createElement('button');
  b.textContent = labels()[word];
  if (primary) b.className = 'primary';
  b.addEventListener('click', act);
  return b;
}
for (const [value, label] of Object.entries(languages)) $('language').add(new Option(label, value));
for (const side of [0, 1]) {
  const box = document.createElement('div');
  box.className = 'paw';
  box.dataset.side = side;
  box.append(document.createElement('strong'));
  for (const action of ['push', 'guard']) {
    const b = document.createElement('button');
    b.dataset.side = side;
    b.dataset.action = action;
    box.append(b);
  }
  $('pads').append(box);
}
const boxes = [...$('pads').children];
function present() {
  const s = labels(),
    home = mode === 'home',
    fighting = mode === 'battle',
    paused = mode === 'paused';
  if (paused) $('game').dataset.pauseScene = suspendedScene?.scene ?? 'battle';
  else delete $('game').dataset.pauseScene;
  document.documentElement.lang = lang;
  document.title = s.title;
  $('language').value = lang;
  $('language').disabled = !(home || mode === 'help' || mode === 'result' || mode === 'error');
  $('sound').textContent = (audio.enabled ? '♪ ' : '♩ × ') + s.sound;
  $('sound').setAttribute('aria-pressed', String(audio.enabled));
  $('pause').textContent = 'Ⅱ ' + s.pause;
  setVisible('pause', fighting);
  setVisible('sound', !fighting && !paused);
  $('banner').querySelector('h1').textContent = s.title;
  $('subtitle').textContent = s.tagline;
  setVisible('banner', home || mode === 'help');
  setVisible('menu', home);
  $('start').textContent = s.start;
  $('help').textContent = s.help;
  setVisible('hud', fighting || paused || mode === 'regroup');
  setVisible('pads', fighting || (paused && needs.length > 0));
  setVisible('player', fighting || paused || mode === 'intro');
  $('player').textContent = s.you;
  for (const [i, box] of boxes.entries()) {
    box.firstChild.textContent = i === 0 ? s.left : s.right;
    for (const b of box.querySelectorAll('button')) {
      b.textContent = (b.dataset.action === 'push' ? '↑ ' : '▰ ') + s[b.dataset.action];
      b.setAttribute('aria-label', box.firstChild.textContent + ' · ' + s[b.dataset.action]);
      b.disabled = paused && (!needs.includes(i) || b.dataset.action !== 'guard');
    }
  }
  const options = $('options');
  options.replaceChildren();
  let status = '';
  switch (mode) {
    case 'help':
      status = s.rules;
      options.append(button('home', homeScreen, true));
      break;
    case 'loading':
      status = s.loading;
      options.append(button('home', homeScreen));
      break;
    case 'error':
      status = s.error;
      options.append(
        button('retry', () => start(), true),
        button('home', homeScreen),
      );
      break;
    case 'intro':
      options.append(button('skip', () => begin(false)));
      break;
    case 'paused':
      status = needs.length ? s.hold : s.pause;
      if (!needs.length) options.append(button('resume', resume, true));
      options.append(button('home', homeScreen));
      break;
    case 'regroup':
      status = s.overtime;
      break;
    case 'finish':
    case 'result': {
      const { winner, reason } = match.result;
      status =
        s[winner === null ? 'draw' : winner === 0 ? 'win' : 'lose'] +
        ' · ' +
        s[reason === 'draw' ? 'shared' : reason];
      if (mode === 'result') {
        status +=
          '\n' +
          s.counters +
          '　' +
          s.left +
          ' ' +
          match.counters[0][0] +
          ' / ' +
          s.right +
          ' ' +
          match.counters[0][1];
        options.append(button('again', start, true), button('home', homeScreen));
      }
      break;
    }
  }
  setVisible('options', options.childElementCount > 0);
  $('status').textContent = status;
  setVisible('status', !!status);
  if (!fighting && !paused) {
    setVisible('cue0', false);
    setVisible('cue1', false);
  }
  if (!fighting) setVisible('signal', false);
  if (match && (fighting || paused || mode === 'regroup')) showBattle();
}
function homeScreen() {
  suspendedScene = null;
  bound.clear();
  nextPreparation();
  raw = [];
  ids.clear();
  held.clear();
  match = null;
  audio.stop();
  arena?.reset();
  change('home');
  if (!arena) preloadHome();
}
async function prepare(ticket) {
  const assets = await loadAssets();
  if (ticket !== generation) return false;
  // A context lost during loading is recoverable; don't convert a valid
  // asset load into an error or start a stale match after the owner leaves.
  while(contextLost || pageSuspended){
    await new Promise(wake=>prepareWakeups.add(wake));
    if(ticket!==generation)return false;
  }
  arena ??= new Arena($('animals'), assets);
  sceneFailure = false;
  return true;
}
function preloadHome() {
  const ticket = generation;
  prepare(ticket).catch((e) => {
    if (ticket === generation && mode === 'home') {
      sceneFailure = true;
      console.warn(e);
      change('error');
    }
  });
}
async function start() {
  const ticket = nextPreparation();
  change('loading');
  audio.unlock();
  audio.stop();
  try {
    if (!(await prepare(ticket))) return;
    round++;
    match = new Match();
    opponent = new Opponent(round);
    seen = 0;
    raw = [];
    ids.clear();
    held.clear();
    needs = [];
    arena.reset({freshMatch:true});
    change('intro');
  } catch (e) {
    if (ticket === generation) {
      sceneFailure = true;
      console.warn(e);
      change('error');
    }
  }
}
function begin(extra) {
  if (extra ? mode !== 'regroup' : mode !== 'intro') return;
  if (extra) {
    match.overtime();
    opponent = new Opponent(round);
    seen = 0;
    arena.reset();
  }
  raw = [];
  ids.clear();
  held.clear();
  needs = [];
  change('battle');
  origin = performance.now();
  showBattle();
}
function advance(target) {
  // Process all browser events with the same integer timestamp in one batch.
  const due = raw.filter((e) => e.t <= target);
  raw = raw.filter((e) => e.t > target);
  match.advanceTo(target, [...ids.batch(due), ...opponent.through(target)]);
  for (const e of match.events.slice(seen)) {
    opponent.observe(e, match.now);
    audio.play(e.type);
  }
  seen = match.events.length;
  if (match.phase === 'regroup' || match.result) {
    ids.clear();
    held.clear();
    raw = [];
    if (match.result) {
      audio.play('end');
      change('finish');
    } else change('regroup');
  }
}
function pause() {
  if (mode !== 'battle') return;
  advance(Math.max(match.now, Math.floor(performance.now() - origin)));
  if (mode !== 'battle') return;
  needs = match.paws[0].flatMap((p, i) => (['guard', 'return'].includes(p.mode) ? [i] : []));
  bound.clear();
  held.clear();
  ids.clear();
  raw = [];
  audio.stop();
  change('paused');
}
function inputSuspended() {
  return document.hidden || contextLost || pageSuspended;
}
function resume() {
  if (mode !== 'paused' || inputSuspended()) return;
  if (suspendedScene) {
    const { scene, elapsed } = suspendedScene;
    suspendedScene = null;
    change(scene);
    entered = performance.now() - elapsed;
    return;
  }
  ids.clear();
  for (const [id, side] of held) {
    ids.active.set(id, side);
    ids.owner[side] = id;
  }
  held.clear();
  raw = [];
  origin = performance.now() - match.now;
  change('battle');
}
const bound = new Set();
function interrupted() {
  if (mode === 'intro' || mode === 'regroup') {
    suspendedScene = { scene: mode, elapsed: performance.now() - entered };
    needs = [];
    ids.clear();
    raw = [];
    audio.stop();
    change('paused');
  } else pause();
  bound.clear();
  if (mode === 'paused') {
    held.clear();
    showBattle();
  }
}
function inputStamp(wall) {
  const time = wall > 1e12 ? wall - performance.timeOrigin : wall;
  return Math.max(match.now + 1, Math.floor(time - origin));
}
function down(b, id, time) {
  const side = Number(b.dataset.side),
    action = b.dataset.action;
  if (mode === 'paused') {
    if (action !== 'guard' || !needs.includes(side) || [...held.values()].includes(side)) return;
    held.set(id, side);
    if (held.size === needs.length) resume();
    else showBattle();
  } else if (mode === 'battle') raw.push({ id, side, action, t: inputStamp(time) });
}
function up(id, time) {
  if (mode === 'paused') {
    held.delete(id);
    showBattle();
  }
  if (mode === 'battle') raw.push({ id, action: 'up', t: inputStamp(time) });
}
$('pads').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled || e.button !== 0 || inputSuspended()) return;
  e.preventDefault();
  try {
    b.setPointerCapture(e.pointerId);
  } catch {
    /* window pointerup also tracks uncaptured pointers */
  }
  bound.add(e.pointerId);
  down(b, e.pointerId, e.timeStamp);
});
window.addEventListener('pointerup', (e) => {
  if (bound.delete(e.pointerId)) up(e.pointerId, e.timeStamp);
});
for (const type of ['pointercancel', 'lostpointercapture'])
  window.addEventListener(type, (e) => {
    if (bound.has(e.pointerId)) interrupted();
  });
$('pads').addEventListener('contextmenu', (e) => e.preventDefault());
const keys = { KeyQ: [0, 'push'], KeyA: [0, 'guard'], KeyO: [1, 'push'], KeyL: [1, 'guard'] };
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.isComposing || !['battle', 'paused'].includes(mode)) return;
  if (e.code === 'Escape' && mode === 'battle') {
    pause();
    return;
  }
  const mapping = keys[e.code];
  if (!mapping) return;
  e.preventDefault();
  if (inputSuspended()) return;
  down(boxes[mapping[0]].querySelector('[data-action=' + mapping[1] + ']'), e.code, e.timeStamp);
});
window.addEventListener('keyup', (e) => {
  if (keys[e.code]) up(e.code, e.timeStamp);
});
window.addEventListener('blur', interrupted);
window.addEventListener('orientationchange', interrupted);
matchMedia('(orientation: portrait)').addEventListener('change', interrupted);
// A non-renderable interval counts once, even if the screen is also hidden
// while WebGL recovers. In particular it cannot spend the finish animation.
function syncRenderClock() {
  const now = performance.now();
  if (inputSuspended()) renderBlockedSince ??= now;
  else if (renderBlockedSince !== null) {
    entered += Math.max(0, now - renderBlockedSince);
    renderBlockedSince = null;
  }
}
// Safari/Chromium can freeze a history entry independently of the tab's
// visibility. Keep one interruption interval even if both signals arrive.
window.addEventListener('pagehide', () => {
  if (pageSuspended) return;
  pageSuspended = true;
  syncRenderClock();
  interrupted();
});
window.addEventListener('pageshow', () => {
  if (!pageSuspended) return;
  pageSuspended = false;
  syncRenderClock();
  arena?.invalidateFrozenView();
  wakePrepare();
});
document.addEventListener('visibilitychange', () => {
  syncRenderClock();
  if (document.hidden) interrupted();
  else arena?.invalidateFrozenView();
});
$('animals').addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  syncRenderClock();
  interrupted();
});
$('animals').addEventListener('webglcontextrestored', () => {
  contextLost = false;
  arena?.invalidateFrozenView();
  syncRenderClock();
  wakePrepare();
});
$('start').onclick = start;
$('help').onclick = () => change('help');
$('pause').onclick = pause;
$('sound').onclick = () => {
  audio.enabled = !audio.enabled;
  save('sound', audio.enabled ? 'on' : 'off');
  if (audio.enabled) {
    audio.unlock();
    audio.play('block');
  } else audio.stop();
  present();
};
$('language').onchange = (e) => {
  lang = e.target.value;
  save('language', lang);
  present();
};

export function showBattle(duel = match) {
  const s = labels();
  const clock =
    (duel.phase === 'overtime' ? '+ ' : '') +
    '0:' +
    String(Math.ceil((duel.limit - duel.now) / 1000)).padStart(2, '0');
  if ($('time').textContent !== clock) $('time').textContent = clock;
  const steps = (duel.position > 0 ? '+' : '') + duel.position / 2;
  if ($('steps').textContent !== steps) $('steps').textContent = steps;
  const signal = duel.phase === 'overtime' ? s.overtime : go[lang];
  if ($('signal').textContent !== signal) $('signal').textContent = signal;
  setVisible('signal', mode === 'battle' && duel.now < 420);
  $('track').setAttribute('aria-label', s.you);
  $('track').setAttribute('aria-valuenow', duel.position / 2);
  $('track').lastChild.style.left = 50 + duel.position * 6.25 + '%';
  for (const [i, box] of boxes.entries()) {
    const p = duel.paws[0][i],
      other = duel.paws[1][1 - i],
      threat = other.mode === 'push',
      ready = p.mode === 'return';
    box.dataset.state = p.mode;
    box.dataset.threat = threat;
    const active = mode === 'paused' && [...held.values()].includes(i);
    const releaseNow = ready && mode === 'battle';
    const guardLabel =
      (active ? '✓ ' : releaseNow ? '↓ ' : '▰ ') + (releaseNow ? s.release : s.guard);
    if (box.lastChild.textContent !== guardLabel) box.lastChild.textContent = guardLabel;
    const cue = $('cue' + i),
      state = ready ? 'return' : threat ? 'threat' : p.mode;
    const glyph = { return: '↓', threat: '!', push: '↑', guard: '▰', caught: '◇', regrip: '↺' }[
      state
    ];
    cue.hidden = !glyph;
    if (cue.textContent !== (glyph ?? '')) cue.textContent = glyph ?? '';
    cue.dataset.action = state;
    box.lastChild.setAttribute(
      'aria-pressed',
      String(mode === 'paused' ? active : p.mode === 'guard' || ready),
    );
  }
}
function position(el, xy, dx = 0, dy = 0) {
  el.style.left = 'calc(' + xy[0] + '% + ' + dx + 'px)';
  el.style.top = 'calc(' + xy[1] + '% + ' + dy + 'px)';
}
let lastDraw = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (inputSuspended()) return;
  let elapsed = now - entered;
  if (mode === 'intro' && elapsed >= 3000) {
    begin(false);
    elapsed = 0;
  }
  if (mode === 'regroup' && elapsed >= 1250) {
    begin(true);
    elapsed = 0;
  }
  if (mode === 'finish' && elapsed >= 2150) {
    change('result');
    elapsed = 2150;
  }
  if (mode === 'battle') {
    advance(Math.max(match.now, Math.floor(now - origin) - 1));
    if (mode === 'battle') showBattle();
    else elapsed = 0;
  }
  if (
    !arena ||
    sceneFailure ||
    (['home', 'help', 'result', 'paused'].includes(mode) && now - lastDraw < 60)
  )
    return;
  lastDraw = now;
  arena.draw(
    suspendedScene?.scene ?? mode,
    suspendedScene?.elapsed ?? (mode === 'result' ? 2150 + elapsed : elapsed),
    match,
    Math.max(0, round),
    mode === 'paused',
  );
  placeBattleLabels();
}
export function placeBattleLabels() {
  if (!$('player').hidden) position($('player'), arena.project(0, 'thighL'), 0, 16);
  if ($('cue0').hidden && $('cue1').hidden) return;
  const wrists = [
    arena.project(0, 'palmL'), arena.project(0, 'palmR'),
    arena.project(1, 'palmL'), arena.project(1, 'palmR'),
  ];
  const { left, right, top, dip } = pawCueLayout(wrists, arena.w, arena.h);
  for (const i of [0, 1]) {
    const cue = $('cue' + i);
    if (cue.hidden) continue;
    cue.style.left = (i ? right : left) + 'px';
    cue.style.top = (top + (cue.dataset.action === 'return' ? dip : 0)) + 'px';
  }
}
landscape($('land'));
present();
requestAnimationFrame(frame);
preloadHome();
