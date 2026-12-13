import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
// Executes the exact shipped bundle with only the device's documented globals.
const code = execFileSync(
  'tar',
  ['-xOzf', 'dist/me.molodtsov.fireplace.tgz', 'me.molodtsov.fireplace/scripts/main.js'],
  { encoding: 'utf8' },
);

test('the bundle has no string literal the Bar would reject', () => {
  // Inspect string tokens, not line length: a minified line can contain many short literals.
  const literals = code.match(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g) || [];
  const longest = Math.max(...literals.map(literal => literal.length - 2));
  assert.ok(longest < 65535, `longest string token is ${longest} characters`);
  assert.ok(code.length < 250 * 1024, 'the Bar loads scripts up to 250 KiB');
});

function runtime(fetchStatus = 200, saved) {
  let handler,
    unbound = false;
  const timeouts = [],
    calls = [];
  const storage = saved && new Map(Object.entries(saved));
  const context = vm.createContext({
    ...(storage && {
      localStorage: {
        getItem: key => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => storage.set(key, String(value)),
      },
    }),
    console: { error() {} },
    Date,
    JSON,
    Promise,
    Math,
    String,
    Number,
    Object,
    Array,
    Error,
    Uint8Array,
    setTimeout(fn, ms) {
      timeouts.push({ fn, ms });
      return timeouts.length;
    },
    clearTimeout() {},
    listen(type, fn) {
      assert.equal(type, 'input');
      handler = fn;
      return () => (unbound = true);
    },
    fetch: async (url, opts = {}) => {
      calls.push({ url, opts });
      return { ok: fetchStatus === 200, status: fetchStatus, json: async () => ({}) };
    },
  });
  vm.runInContext(code, context, { timeout: 2000 });
  const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return {
    calls,
    timeouts,
    storage,
    flush,
    input: e => handler(e),
    next: async () => {
      timeouts.shift().fn();
      await flush();
    },
    get unbound() {
      return unbound;
    },
  };
}
const draws = r =>
  r.calls
    .filter(c => c.opts.method === 'POST' && c.url.endsWith('/display/draw'))
    .map(c => JSON.parse(c.opts.body));

test('draws one front bitmap per frame at priority 50', async () => {
  const r = runtime();
  await r.flush();
  await r.next();
  const [a, b] = draws(r);
  assert.equal(a.application_name, 'me.molodtsov.fireplace');
  assert.equal(a.priority, 50);
  assert.equal(a.elements.length, 1);
  assert.deepEqual(
    { ...a.elements[0], data: undefined },
    {
      id: 'fire',
      type: 'xpmbitmap',
      display: 'front',
      x: 0,
      y: 0,
      align: 'top_left',
      data: undefined,
    },
  );
  assert.match(a.elements[0].data, /^! XPM2\n72 16 16 1\n/);
  assert.notEqual(a.elements[0].data, b.elements[0].data);
});

test('backs off when drawing fails', async () => {
  const r = runtime(500);
  await r.flush();
  assert.equal(r.timeouts.at(-1).ms > 900, true);
  await r.next();
  assert.equal(r.timeouts.at(-1).ms > 1900, true);
});

test('the wheel changes the flame level and Back quits', async () => {
  const r = runtime();
  await r.flush();
  r.input({ key: 'encoder', delta: 1 });
  r.input({ key: 'back', action: 'press' });
  assert.equal(r.unbound, false);
  r.input({ key: 'back', action: 'short' });
  await r.flush();
  const last = r.calls.at(-1);
  assert.equal(last.opts.method, 'DELETE');
  assert.match(last.url, /display\/draw\?application_name=me\.molodtsov\.fireplace$/);
  r.timeouts.at(-1).fn();
  assert.equal(r.unbound, true);
});

// The crackle: clips from the package, chained while the fire is on screen.
const packaged = execFileSync('tar', ['-tzf', 'dist/me.molodtsov.fireplace.tgz'], {
  encoding: 'utf8',
});
const audio = r => r.calls.filter(c => c.url.endsWith('/audio/play'));
const clips = r =>
  audio(r)
    .filter(c => c.opts.method === 'POST')
    .map(c => JSON.parse(c.opts.body));
// The clip timer is the long one; the frame timer is at most a frame.
const nextClip = r => r.timeouts.find(t => t.ms > 2000);

test('plays the crackle of the current level once the fire is drawn', async () => {
  const r = runtime(200, { level: '2' });
  await r.flush();
  const [first] = clips(r);
  assert.equal(first.application_name, 'me.molodtsov.fireplace');
  assert.match(first.path, /^sounds\/fire2[0-2]\.snd$/);
  assert.ok(packaged.includes('me.molodtsov.fireplace/' + first.path), first.path);
  // The next clip is booked 20 ms before this one ends, and is never the same one.
  const booked = nextClip(r);
  assert.ok(booked.ms > 2900 && booked.ms <= 2980, String(booked.ms));
  let previous = first.path;
  for (let i = 0; i < 6; i++) {
    r.timeouts.splice(r.timeouts.indexOf(nextClip(r)), 1)[0].fn();
    await r.flush();
    const path = clips(r).at(-1).path;
    assert.notEqual(path, previous);
    assert.ok(packaged.includes('me.molodtsov.fireplace/' + path), path);
    previous = path;
  }
});

test('the crackle follows the wheel', async () => {
  const r = runtime(200, { level: '3' });
  await r.flush();
  r.input({ key: 'encoder', delta: 1 });
  r.input({ key: 'encoder', delta: 1 });
  const before = clips(r).length;
  const settle = r.timeouts.filter(t => t.ms === 150);
  assert.equal(settle.length, 2);
  settle.at(-1).fn();
  await r.flush();
  assert.equal(clips(r).length, before + 1);
  assert.match(clips(r).at(-1).path, /^sounds\/fire5[0-2]\.snd$/);
});

test('OK turns the crackle off and on, and the choice is kept', async () => {
  const r = runtime(200, {});
  await r.flush();
  assert.equal(clips(r).length, 1);
  r.input({ key: 'ok', action: 'press' });
  assert.equal(audio(r).length, 1);
  r.input({ key: 'ok', action: 'short' });
  assert.equal(audio(r).at(-1).opts.method, 'DELETE');
  assert.equal(r.storage.get('sound'), 'off');
  // The booked clip finds the sound off and plays nothing.
  nextClip(r).fn();
  await r.flush();
  assert.equal(clips(r).length, 1);
  r.input({ key: 'ok', action: 'short' });
  await r.flush();
  assert.equal(clips(r).length, 2);
  assert.equal(r.storage.get('sound'), 'on');

  const quiet = runtime(200, { sound: 'off' });
  await quiet.flush();
  await quiet.next();
  assert.equal(audio(quiet).length, 0);
});

test('stays silent while Busy holds the screen', async () => {
  const r = runtime(409);
  await r.flush();
  await r.next();
  assert.equal(audio(r).length, 0);
});

test('a clip that starts as the sound is turned off is silenced', async () => {
  const r = runtime(200, {});
  await r.flush();
  nextClip(r).fn(); // asks for the next clip
  r.input({ key: 'ok', action: 'short' }); // turned off while the Bar answers
  await r.flush();
  const methods = audio(r).map(c => c.opts.method);
  assert.deepEqual(methods, ['POST', 'POST', 'DELETE', 'DELETE']);
});

test('Back stops the crackle with the fire', async () => {
  const r = runtime();
  await r.flush();
  r.input({ key: 'back', action: 'short' });
  await r.flush();
  const [stop, clear] = r.calls.filter(c => c.opts.method === 'DELETE');
  assert.match(stop.url, /\/audio\/play$/);
  assert.match(clear.url, /display\/draw\?application_name=/);
});
