import { createPlayer, next, setLevel } from '../shared/player.js';
import { CLIP_MS, LEAD, pickVariant, soundPath } from '../shared/sound.js';
import manifest from './appmeta/manifest.json';
const APP = manifest.id,
  BASE = 'http://localhost/api',
  FRAME = 80, // ms per frame (12.5 fps)
  IDLE = 25, // ms left to the firmware after every frame, so the Bar keeps up with buttons
  SETTLE = 150, // ms after the last turn of the wheel before the sound follows the new level
  RETRY = 10000; // ms before trying the sound again after the Bar refused a clip
let fire,
  stopped = false,
  drawing = false,
  backoff = 1000,
  timer,
  unbind;
// The crackle: clips chained while the fire is on screen (see shared/sound.js).
let sound = true, // OK turns it off and on
  shown = false, // the last draw succeeded, so the fire is on screen
  playing = false, // clips are being chained
  nextAt = 0, // when to ask for the next clip
  heardUntil = 0, // when the last clip asked for ends
  variant = -1,
  retryAt = 0,
  clipTimer,
  settleTimer;

function report(where, e) {
  console.error('Fireplace ' + where + ': ' + (e && e.message ? e.message : String(e)));
}

function stored(key) {
  try {
    if (typeof localStorage !== 'undefined') return localStorage.getItem(key);
  } catch {}
  return null;
}

function store(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {}
}

function savedLevel() {
  return Number(stored('level')) || 3;
}

function saveLevel() {
  store('level', String(fire.level));
}

function audio(method, body) {
  const init = { method, headers: { 'Content-Type': 'application/json' } };
  if (body !== undefined) init.body = body;
  return fetch(BASE + '/audio/play', init);
}

// Asks for a clip and books the next one LEAD ms before this one ends. Bookings follow the clock,
// not the Bar's answers, so a late timer or a slow answer does not add up; after a stall (the
// Bar was busy), the chain starts afresh.
async function clip() {
  clipTimer = undefined;
  if (stopped || !sound || !shown) {
    playing = false;
    return;
  }
  const now = Date.now();
  if (now > nextAt + 250) nextAt = now;
  variant = pickVariant(variant, Math.random());
  const path = soundPath(fire.level, variant);
  heardUntil = now + CLIP_MS;
  nextAt += CLIP_MS - LEAD;
  clipTimer = setTimeout(playClip, Math.max(IDLE, nextAt - Date.now()));
  try {
    const r = await audio('POST', JSON.stringify({ application_name: APP, path }));
    if (!r.ok) throw new Error('Sound failed: HTTP ' + r.status);
    // Turned off or quit while the Bar was answering: silence the clip that just started.
    if (stopped || !sound) void audio('DELETE').catch(() => {});
  } catch (e) {
    report('sound', e);
    stopSound(false);
    retryAt = Date.now() + RETRY;
  }
}

function playClip() {
  void clip().catch(e => report('sound', e));
}

function startSound() {
  if (playing || stopped || !sound || !shown || Date.now() < retryAt) return;
  playing = true;
  nextAt = Date.now();
  playClip();
}

// Stops the chain. `silence` also cuts the clip still sounding; when the fire merely loses the
// screen, the clip is left to end on its own, so a sound of the Bar's own is never cut.
function stopSound(silence) {
  playing = false;
  clearTimeout(clipTimer);
  clipTimer = undefined;
  if (silence && Date.now() < heardUntil) {
    heardUntil = 0;
    void audio('DELETE').catch(() => {}); // 410 when nothing plays
  }
}

// A new level is heard at once, rather than when the clip that plays ends.
function followLevel() {
  settleTimer = undefined;
  if (!playing || stopped) return;
  clearTimeout(clipTimer);
  nextAt = Date.now();
  playClip();
}

async function frame() {
  if (stopped || drawing) return;
  drawing = true;
  const start = Date.now();
  let wait = FRAME;
  try {
    const r = await fetch(BASE + '/display/draw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        application_name: APP,
        priority: 50,
        elements: [
          {
            id: 'fire',
            type: 'xpmbitmap',
            display: 'front',
            x: 0,
            y: 0,
            align: 'top_left',
            data: next(fire),
          },
        ],
      }),
    });
    if (!r.ok) throw new Error('Draw failed: HTTP ' + r.status);
    backoff = 1000;
    shown = true;
  } catch (e) {
    // Busy's own screens (409) and errors: the chain of clips stops at the next one.
    shown = false;
    report('draw', e);
    wait = backoff;
    backoff = Math.min(backoff * 2, 30000);
  } finally {
    drawing = false;
  }
  if (!stopped) timer = setTimeout(tick, Math.max(IDLE, wait - (Date.now() - start)));
  startSound();
}

function tick() {
  void frame().catch(e => report('frame', e));
}

async function quit() {
  if (stopped) return;
  stopped = true;
  clearTimeout(timer);
  clearTimeout(settleTimer);
  stopSound(true);
  // Wait for the frame in flight so a late draw cannot reappear after the clear.
  while (drawing) await new Promise(r => setTimeout(r, 50));
  try {
    await fetch(BASE + '/display/draw?application_name=' + APP, { method: 'DELETE' });
  } catch (e) {
    report('quit', e);
  }
  setTimeout(unbind, 0);
}

function main() {
  fire = createPlayer(savedLevel());
  sound = stored('sound') !== 'off';
  unbind = listen('input', event => {
    if (stopped) return;
    if (event.key === 'encoder') {
      setLevel(fire, fire.level + ((event.delta || 1) > 0 ? 1 : -1));
      saveLevel();
      if (playing) {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(followLevel, SETTLE);
      }
    } else if (event.key === 'ok' && event.action === 'short') {
      sound = !sound;
      store('sound', sound ? 'on' : 'off');
      if (sound) {
        retryAt = 0;
        startSound();
      } else stopSound(true);
    } else if (event.key === 'back' && event.action === 'short') {
      void quit().catch(e => report('quit', e));
    }
  });
  tick();
}
main();
