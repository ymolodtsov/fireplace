// The fire's sound on the Bar. The firmware plays one .snd file at a time, with no loop and no
// mixing, so the crackle is cut into short clips that the app chains: VARIANTS clips per flame
// level, CLIP_MS each, never the same one twice in a row. Every clip starts and ends in a lull of
// the fire, so a join sounds like the flames breathing rather than a cut.
export const LEVELS = 5;
export const VARIANTS = 3;
export const RATE = 44100; // the Bar's only format: raw 16-bit mono PCM at 44.1 kHz
export const CLIP = 3 * RATE; // samples per clip
export const CLIP_MS = (CLIP / RATE) * 1000;
// Each clip is asked for LEAD ms before the previous one ends. The Bar answers some requests
// faster than others, and cutting the end of the previous clip's 60 ms fade-out is better than a
// gap of silence; either way it falls in the lull.
export const LEAD = 20;

export function soundPath(level, variant) {
  return 'sounds/fire' + level + variant + '.snd';
}

// Any variant but the previous one, from a random number in [0, 1).
export function pickVariant(previous, random) {
  if (previous < 0 || previous >= VARIANTS) return Math.floor(random * VARIANTS) % VARIANTS;
  return (previous + 1 + Math.floor(random * (VARIANTS - 1))) % VARIANTS;
}
