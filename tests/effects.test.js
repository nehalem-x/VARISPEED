'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');

test('trecho aceita os pontos em qualquer ordem e fica dentro do áudio', () => {
  assert.deepEqual(Core.region(4, 2, 10), { start: 2, end: 4 });
  assert.deepEqual(Core.region(-3, 99, 10), { start: 0, end: 10 });
  assert.equal(Core.region(2, 2.05, 10), null);
  assert.equal(Core.region(NaN, undefined, 10), null);
  assert.equal(Core.region(1, 2, 0), null);
});

test('reverb em zero deixa o som direto intacto', () => {
  assert.deepEqual(Core.reverbMix(0), { dry: 1, wet: 0 });
  assert.deepEqual(Core.reverbMix(-20), Core.reverbMix(0));
  assert.deepEqual(Core.reverbMix(500), Core.reverbMix(100));
  assert.ok(Core.reverbMix(60).wet > Core.reverbMix(30).wet);
});

test('a resposta do reverb se repete, some no fim e difere entre os canais', () => {
  const left = Core.reverbImpulse(8000, 0);
  assert.equal(left.length, Math.round(8000 * Core.REVERB_SECONDS));
  assert.deepEqual(left, Core.reverbImpulse(8000, 0));
  assert.notDeepEqual(left, Core.reverbImpulse(8000, 1));
  assert.ok(left.every((v) => Number.isFinite(v) && Math.abs(v) <= 1));
  const energy = (a, b) => left.slice(a, b).reduce((sum, v) => sum + v * v, 0);
  assert.ok(energy(0, 4000) > 1000 * energy(left.length - 4000, left.length));
});
