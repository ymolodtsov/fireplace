// Writes dist/crackle.wav to hear the fire as the Bar plays it: each level for 12 seconds, from
// 1 to 5, its clips chained in random order and each one cut LEAD ms before its end by the next,
// with the timing jitter of a real Bar. Run `npm run sounds` first after changing the crackle.
// Usage: node scripts/listen.mjs [level]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { CLIP, LEAD, LEVELS, RATE, VARIANTS, pickVariant, soundPath } from '../shared/sound.js';

const only = Number(process.argv[2]);
const levels = only >= 1 && only <= LEVELS ? [only] : [1, 2, 3, 4, 5];
const ms = n => Math.round((n * RATE) / 1000);
const out = new Int16Array(levels.length * 12 * RATE);
let at = 0,
  variant = -1;
for (const [i, level] of levels.entries()) {
  const end = (i + 1) * 12 * RATE;
  while (at < end) {
    variant = pickVariant(variant, Math.random());
    const file = await readFile(new URL('../src/' + soundPath(level, variant), import.meta.url));
    const clip = new Int16Array(CLIP);
    for (let k = 0; k < CLIP; k++) clip[k] = file.readInt16LE(2 * k);
    out.set(clip.subarray(0, Math.max(0, Math.min(CLIP, out.length - at))), at);
    // The next clip starts LEAD ms early, give or take 15 ms of timer and request jitter.
    at += CLIP - ms(LEAD) + ms((Math.random() - 0.5) * 30);
  }
  at = Math.max(at, end);
}
const wav = Buffer.alloc(44 + out.length * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + out.length * 2, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); // PCM
wav.writeUInt16LE(1, 22); // mono
wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(out.length * 2, 40);
out.forEach((v, k) => wav.writeInt16LE(v, 44 + 2 * k));
await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/crackle.wav', import.meta.url), wav);
console.log(
  `dist/crackle.wav: level ${levels.join(', ')}, ${out.length / RATE} s, ${VARIANTS} clips each`,
);
