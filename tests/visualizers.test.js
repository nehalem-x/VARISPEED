'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');

const spectrum = (hz, sampleRate = 48000, bins = 1024) => {
  const out = new Uint8Array(bins);
  const at = Math.round(hz / (sampleRate / 2 / bins));
  for (let i = -2; i <= 2; i++) if (out[at + i] !== undefined) out[at + i] = 230 - Math.abs(i) * 50;
  return out;
};

test('areia: som mais agudo desenha uma figura mais fina', () => {
  const low = Core.sandTone(spectrum(110), 48000);
  const high = Core.sandTone(spectrum(1760), 48000);
  const order = (t) => t.n ** 2 + t.m ** 2;
  assert.ok(order(high) > order(low));
  assert.ok(low.level > 0);
  assert.notEqual(low.n, low.m); // n = m daria uma placa sem linhas
});

test('areia: baixar a velocidade simplifica a figura', () => {
  const order = (hz) => { const t = Core.sandTone(spectrum(hz), 48000); return t.n ** 2 + t.m ** 2; };
  assert.ok(order(880) >= order(660) && order(660) >= order(440) && order(880) > order(440));
});

test('areia: silêncio não escolhe figura', () => {
  assert.equal(Core.sandTone(new Uint8Array(1024), 48000).level, 0);
});

test('areia: a placa para de vibrar nas linhas e vibra fora delas', () => {
  // cos(nπx)cos(mπy) − cos(mπx)cos(nπy) é zero na diagonal.
  assert.ok(Math.abs(Core.plateHeight(0.3, 0.3, 2, 5)) < 1e-9);
  assert.ok(Math.abs(Core.plateHeight(0, 1, 1, 2)) > 0.5);
});

test('disco: a agulha lê o instante atual e o sulco guarda o que já tocou', () => {
  const n = 1000, duration = 100;
  const min = new Float32Array(n), max = new Float32Array(n);
  max[500] = 1; // um estalo em 50 s
  const peaks = { min, max, n, gain: 1 };
  const turns = 4, steps = 90;
  const now = Core.grooveLevels(peaks, 50.05, duration, turns, steps);
  assert.equal(now.length, turns * steps);
  assert.ok(now[0] > 0.9);
  // Uma volta depois, o mesmo estalo está um sulco para dentro.
  const later = Core.grooveLevels(peaks, 50.05 + Core.TURN_SECONDS, duration, turns, steps);
  assert.equal(later[0], 0);
  assert.ok(Math.max(...later.slice(steps - 1, steps + 2)) > 0.9);
});

test('disco: antes do começo da música o sulco está liso', () => {
  const n = 100;
  const peaks = { min: new Float32Array(n).fill(-1), max: new Float32Array(n).fill(1), n, gain: 1 };
  const out = Core.grooveLevels(peaks, 1, 10, 3, 60);
  assert.ok(out[0] > 0.9);
  assert.equal(out[out.length - 1], 0);
});
