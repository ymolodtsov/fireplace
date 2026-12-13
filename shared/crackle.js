// Synthesizes the fire's crackle for scripts/sounds.mjs, from a fixed seed: no recordings, only
// filtered noise. A level is a recipe (how loud the flames breathe, how often wood cracks and sap
// pops); each clip is one draw of it. Everything happens off the Bar.
//
// What makes it warm: the breath of the flames is dark noise, mostly below 1 kHz, and the snaps
// are rounded off above 2–3 kHz. What keeps it a fire: nothing in it has a pitch. Every event is
// a burst of noise through broad, non-resonant filters (Q 0.5), because a damped tone or a sharp
// filter peak sounds like a drop of water, not like wood.
import { RATE, CLIP, LEVELS, VARIANTS } from './sound.js';

// Per level, 1–5, as the sound is designed, before levelling. tone: where the
// breath of the flames rolls off (Hz); breath: its loudness (dB RMS); air: a hiss of rushing air
// in it (share of the breath); flutter: fast flicker of the breath. rates (events per second)
// and peaks (typical peak, dB) of four kinds of event: crackles (ticks), wood cracking, pops of
// sap, and a quiet sizzle. A stronger fire breathes louder and brighter, and crackles more often and
// harder: from level 1 to 5 the breath rises 8 dB, and the crackle 5 dB and comes five times as
// often. Embers (level 1) only tick and crack; pops of sap come with real flames.
// prettier-ignore
export const RECIPES = [
  { tone: 360, breath: -35, air: 0, flutter: 0.08, rates: [1.8, 0.8, 0, 3], peaks: [-11, -7, -7, -26] },
  { tone: 450, breath: -33, air: 0.08, flutter: 0.1, rates: [3, 1.2, 0.12, 6], peaks: [-10, -6, -5.5, -24] },
  { tone: 560, breath: -32, air: 0.12, flutter: 0.13, rates: [4, 1.4, 0.24, 10], peaks: [-9, -5, -3.5, -22] },
  { tone: 700, breath: -30, air: 0.16, flutter: 0.16, rates: [6.5, 2.1, 0.36, 18], peaks: [-8, -4, -2.5, -21] },
  { tone: 860, breath: -27, air: 0.2, flutter: 0.2, rates: [10, 3, 0.5, 28], peaks: [-6, -2, -1.5, -19] },
];

const ms = n => Math.round((n * RATE) / 1000);

function random(seed) {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

const gauss = rand => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const between = (rand, lo, hi) => lo * Math.pow(hi / lo, rand()); // log-uniform

// Second-order filters (RBJ cookbook), applied in place. The band-pass peaks at 0 dB.
function biquad(kind, f, q) {
  const w = (2 * Math.PI * f) / RATE,
    cos = Math.cos(w),
    alpha = Math.sin(w) / (2 * q),
    a0 = 1 + alpha;
  const b =
    kind === 'lowpass'
      ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2]
      : kind === 'highpass'
        ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2]
        : [alpha, 0, -alpha];
  return [b[0] / a0, b[1] / a0, b[2] / a0, (-2 * cos) / a0, (1 - alpha) / a0];
}

function filter(x, kind, f, q) {
  const [b0, b1, b2, a1, a2] = biquad(kind, f, q);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i],
      y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

const noise = (n, rand) => Float64Array.from({ length: n }, () => rand() * 2 - 1);

function rms(x) {
  let sum = 0;
  for (const v of x) sum += v * v;
  return Math.sqrt(sum / x.length);
}

function peakTo(x, peak) {
  let max = 0;
  for (const v of x) max = Math.max(max, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] *= peak / (max || 1);
  return x;
}

// A smooth random curve in [0, 1], one random value every `step` seconds.
function wander(n, step, rand) {
  const span = step * RATE,
    knots = Float64Array.from({ length: Math.ceil(n / span) + 2 }, rand),
    out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = i / span,
      j = Math.floor(p),
      s = (1 - Math.cos(Math.PI * (p - j))) / 2;
    out[i] = knots[j] * (1 - s) + knots[j + 1] * s;
  }
  return out;
}

// How lively the fire is over the clip, about 0.35–1: slow swells, quicker flickers.
function liveliness(r, rand) {
  const slow = wander(CLIP, 0.7, rand),
    quick = wander(CLIP, 0.11, rand),
    flicker = wander(CLIP, 0.045, rand),
    out = new Float64Array(CLIP);
  for (let i = 0; i < CLIP; i++)
    out[i] = (0.35 + 0.5 * slow[i] + 0.15 * quick[i]) * (1 - r.flutter * flicker[i]);
  return out;
}

// The breath of the flames: dark noise that swells with the fire, dipping at both ends of the
// clip so that joins fall in a lull.
const LULL = 0.5,
  LULL_RAMP = ms(250);
function breath(r, live, rand) {
  const roar = filter(
    filter(filter(noise(CLIP, rand), 'highpass', 110, 0.7), 'lowpass', r.tone, 0.6),
    'lowpass',
    r.tone * 1.7,
    0.5,
  );
  const air = filter(filter(noise(CLIP, rand), 'bandpass', 1500, 0.7), 'lowpass', 3500, 0.6);
  const level = Math.pow(10, r.breath / 20),
    roarGain = level / rms(roar),
    airGain = (level * r.air) / (rms(air) || 1),
    out = new Float64Array(CLIP);
  for (let i = 0; i < CLIP; i++) {
    const edge = Math.min(i, CLIP - 1 - i) / LULL_RAMP,
      lull = edge >= 1 ? 1 : LULL + ((1 - LULL) * (1 - Math.cos(Math.PI * edge))) / 2;
    out[i] = (roar[i] * roarGain + air[i] * airGain * live[i]) * live[i] * lull;
  }
  return out;
}

// Event times: a Poisson process whose rate follows the fire's liveliness (squared, so flare-ups
// bring clusters of crackle), kept clear of the clip's ends.
function times(rate, live, rand, last) {
  const out = [],
    from = ms(30),
    to = CLIP - last;
  if (!rate) return out;
  for (let t = from; ;) {
    t += Math.round((-Math.log(1 - rand()) / (rate / 0.49)) * RATE);
    if (t >= to) return out;
    if (rand() < live[t] * live[t]) out.push(t);
  }
}

// A short burst of noise that dies away in `tau` samples.
function burst(buf, at, tau, gain, rand) {
  for (let k = 0; k < 6 * tau && at + k < buf.length; k++)
    buf[at + k] += gain * (rand() * 2 - 1) * Math.exp(-k / tau);
}

// A run of tiny snaps, each a fraction of a millisecond, the gaps growing along the run: the
// crackle of a fire is many small snaps in a row, not one click.
function snaps(buf, at, count, spread, gain, rand) {
  for (let i = 0, t = at; i < count && t < buf.length; i++) {
    burst(buf, t, between(rand, 2, 8), gain * (0.35 + 0.65 * rand()), rand);
    t += 1 + Math.round(((-Math.log(1 - rand()) * spread) / count) * (0.5 + i / count));
  }
}

// Broad band-limiting with no resonance: nothing rings, so nothing has a pitch.
const band = (x, low, high) => filter(filter(x, 'highpass', low, 0.5), 'lowpass', high, 0.5);

// A crackle: three to ten snaps within a few tens of milliseconds.
function tick(rand) {
  const buf = new Float64Array(ms(50));
  snaps(buf, 0, 3 + Math.floor(rand() * 8), ms(3 + rand() * 30), 1, rand);
  return peakTo(band(buf, between(rand, 350, 700), between(rand, 1800, 3200)), 1);
}

// Wood cracking: a dull knock of noise, a few milliseconds long, then splinters.
function crack(rand) {
  const knock = new Float64Array(ms(100)),
    splinters = new Float64Array(knock.length);
  burst(knock, 0, between(rand, ms(2.5), ms(7)), 1, rand);
  band(knock, 150, between(rand, 900, 2000));
  peakTo(knock, 1);
  snaps(splinters, ms(1 + rand() * 4), 3 + Math.floor(rand() * 8), ms(10 + rand() * 50), 1, rand);
  peakTo(band(splinters, 400, between(rand, 2200, 3200)), 0.4 + 0.3 * rand());
  for (let k = 0; k < knock.length; k++) knock[k] += splinters[k];
  return peakTo(knock, 1);
}

// A pop of sap: a sharp snap, a soft puff of air under it, and bits of crackle flying off.
function pop(rand) {
  const buf = new Float64Array(ms(200)),
    puff = new Float64Array(buf.length),
    bits = new Float64Array(buf.length);
  burst(buf, 0, between(rand, 10, 35), 1, rand);
  band(buf, 200, 3000);
  peakTo(buf, 1);
  burst(puff, 0, between(rand, ms(8), ms(20)), 1, rand);
  peakTo(band(puff, 90, between(rand, 300, 600)), 0.6);
  snaps(bits, ms(6), 4 + Math.floor(rand() * 9), ms(20 + rand() * 90), 1, rand);
  peakTo(band(bits, 400, between(rand, 2200, 3200)), 0.2 + 0.25 * rand());
  for (let k = 0; k < buf.length; k++) buf[k] += puff[k] + bits[k];
  return peakTo(buf, 1);
}

// Sizzle: single, tiny snaps of sap, soft and low.
function sizzle(rand) {
  const buf = new Float64Array(ms(4));
  burst(buf, 0, between(rand, 3, 9), 1, rand);
  return peakTo(band(buf, 900, between(rand, 2400, 3200)), 1);
}

// The four kinds of event, for the tests.
export const EVENTS = { tick, crack, pop, sizzle };
export { random };

function add(out, at, event, gain) {
  for (let k = 0; k < event.length && at + k < out.length; k++) out[at + k] += gain * event[k];
}

// One clip at a level, before levelling.
export function clip(level, variant) {
  const r = RECIPES[level - 1],
    rand = random(0x5eed + level * 7919 + variant * 104729),
    live = liveliness(r, rand),
    out = breath(r, live, rand);
  // Each event's peak spreads around the recipe's: mostly within 4 dB, never 6 dB louder.
  const peak = (db, sigma) =>
    Math.pow(10, db / 20) * Math.exp(sigma * Math.max(-2, Math.min(1.5, gauss(rand))));
  const [ticks, cracks, pops, sizzles] = r.rates,
    [tickDb, crackDb, popDb, sizzleDb] = r.peaks;
  for (const t of times(sizzles, live, rand, ms(70)))
    add(out, t, sizzle(rand), peak(sizzleDb, 0.5));
  for (const t of times(ticks, live, rand, ms(90))) add(out, t, tick(rand), peak(tickDb, 0.45));
  for (const t of times(cracks, live, rand, ms(150))) add(out, t, crack(rand), peak(crackDb, 0.4));
  for (const t of times(pops, live, rand, ms(450))) add(out, t, pop(rand), peak(popDb, 0.3));
  // Nothing under 90 Hz reaches the room from the Bar's small speaker, and a roll-off above
  // 4 kHz keeps the snaps round.
  return band(out, 90, 4000);
}

// ------------------------------------------------------------------------------------ analysis

// In-place radix-2 FFT of a complex signal held as two arrays (the length a power of two), for
// the tests.
export function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len,
      wr = Math.cos(angle),
      wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = a + len / 2,
          tr = re[b] * cr - im[b] * ci,
          ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

// ------------------------------------------------------------------------------------ finishing

// Peaks above 70% of the ceiling are rounded off rather than clipped.
function soften(x, ceiling = 0.94) {
  const knee = 0.7 * ceiling;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > knee)
      x[i] = Math.sign(x[i]) * (knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee)));
  }
  return x;
}

// Short fades in and out, so a clip starts and stops on silence whatever the firmware does. The
// fade-out is longer: the next clip usually cuts its last LEAD ms (see shared/sound.js).
const FADE_IN = ms(8),
  FADE_OUT = ms(60);
function fade(x) {
  for (let i = 0; i < FADE_IN; i++) x[i] *= (1 - Math.cos((Math.PI * i) / FADE_IN)) / 2;
  for (let i = 0; i < FADE_OUT; i++)
    x[x.length - 1 - i] *= (1 - Math.cos((Math.PI * i) / FADE_OUT)) / 2;
  return x;
}

export function toPcm(x) {
  return Int16Array.from(x, v => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
}

// Loudness of each finished level (dB RMS): an even 3 dB ladder. The recipes land close to it;
// a small correction, at most 4 dB, keeps a few random pops from making one level louder than
// the next.
export const LADDER = [-37, -34, -31, -28, -25];

// Every clip of a level, set on the ladder together so that the variants keep their natural
// differences, then peaks rounded off and ends faded.
//
// The firmware's speaker curve (scripts/audio_eq.txt, which its scripts/audio.py applies to the
// Bar's own beeps) is not applied: its narrow boosts of 15–21 dB around 1.6, 3.3 and 6.7 kHz made
// every snap ring with a pitch, like a drop of water.
export function renderLevel(level) {
  const clips = [];
  for (let v = 0; v < VARIANTS; v++) clips.push(clip(level, v));
  let sum = 0;
  for (const c of clips) for (const v of c) sum += v * v;
  const now = 10 * Math.log10(sum / (VARIANTS * CLIP)),
    shift = Math.max(-4, Math.min(4, LADDER[level - 1] - now)),
    gain = Math.pow(10, shift / 20);
  return clips.map(c => toPcm(fade(soften(c.map(v => v * gain)))));
}

export function renderAll() {
  const out = [];
  for (let level = 1; level <= LEVELS; level++) out.push(renderLevel(level));
  return out;
}
