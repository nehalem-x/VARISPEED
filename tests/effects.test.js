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

test('parada de fita: o som já sumiu quando a velocidade chega ao fim', () => {
  const start = Core.tapeBrake(0);
  assert.deepEqual([start.rate, start.gain], [1, 1]);
  let last = start;
  for (let i = 1; i <= 200; i++) {
    const now = Core.tapeBrake(i / 200);
    assert.ok(now.rate <= last.rate && now.gain <= last.gain, `sobe em ${i / 200}`);
    // Nenhum degrau que o ouvido perceba como corte.
    assert.ok(last.gain - now.gain < 0.02, `degrau de volume em ${i / 200}`);
    last = now;
  }
  assert.equal(last.gain, 0);
  // Perto do fim quase não há volume: é isso que tira o corte.
  assert.ok(Core.tapeBrake(0.95).gain < 0.02);
  // No primeiro terço o que se ouve é a queda da velocidade, não a do volume.
  assert.ok(Core.tapeBrake(0.3).gain > 0.9);
  assert.ok(Core.tapeBrake(0.3).rate < 0.7);
});

test('graves: em zero não mudam nada e no máximo abaixam o resto para caber', () => {
  assert.deepEqual(Core.bassMix(0), { boost: 0, trim: 1 });
  const full = Core.bassMix(100);
  assert.equal(full.boost, 12);
  assert.ok(full.trim < 1 && full.trim > 0.5);
  assert.deepEqual(Core.bassMix(999), full);
});

test('8D: a profundidade nunca joga o som inteiro para um lado só', () => {
  assert.equal(Core.spinDepth(0), 0);
  assert.ok(Core.spinDepth(100) <= 0.9);
  assert.ok(Core.spinDepth(50) > 0);
});

test('plano de exportação: 8D sai em estéreo mesmo com fonte mono', () => {
  const base = { duration: 2, sourceRate: 44100, channels: 1, rate: 100, sampleRate: 44100 };
  assert.equal(Core.exportPlan(base).channels, 1);
  assert.equal(Core.exportPlan({ ...base, spin: 40 }).channels, 2);
  assert.equal(Core.exportPlan({ ...base, spin: 40 }).frames, 88200);
});

test('estilos: cada um tem os quatro ajustes dentro dos limites', () => {
  assert.ok(Core.STYLES.length >= 3);
  for (const style of Core.STYLES) {
    assert.ok(style.name && style.id);
    assert.ok(style.rate >= 25 && style.rate <= 400);
    for (const k of Core.EFFECTS) assert.ok(style[k] >= 0 && style[k] <= 100, `${style.id}.${k}`);
  }
  const original = Core.STYLES.find((s) => s.id === 'original');
  assert.deepEqual([original.rate, original.reverb, original.bass, original.spin], [100, 0, 0, 0]);
});
