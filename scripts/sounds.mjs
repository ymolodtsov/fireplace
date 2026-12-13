// Synthesizes the fire's crackle into src/sounds/fire<level><variant>.snd (raw 16-bit mono PCM at
// 44.1 kHz, the only format the Bar plays). Generated and committed, like shared/frames.js, so a
// plain `busy-cli build` needs nothing else.
import { mkdir, writeFile } from 'node:fs/promises';
import { renderAll } from '../shared/crackle.js';
import { soundPath, RATE } from '../shared/sound.js';

const dir = new URL('../src/', import.meta.url);
await mkdir(new URL('sounds/', dir), { recursive: true });
let bytes = 0;
const levels = renderAll();
for (let level = 1; level <= levels.length; level++)
  for (let variant = 0; variant < levels[level - 1].length; variant++) {
    const pcm = levels[level - 1][variant];
    // Little-endian, as the Bar reads it, whatever machine this runs on.
    const out = Buffer.alloc(pcm.length * 2);
    pcm.forEach((v, i) => out.writeInt16LE(v, i * 2));
    await writeFile(new URL(soundPath(level, variant), dir), out);
    bytes += out.length;
  }
const clips = levels.length * levels[0].length;
console.log(
  `Synthesized ${clips} clips of ${levels[0][0].length / RATE} s: ${Math.round(bytes / 1024)} KB`,
);
