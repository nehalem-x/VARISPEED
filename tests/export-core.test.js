'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../core.js');

const ascii = (text) => Array.from(text, (c) => c.charCodeAt(0));
const u32le = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const u32be = (n) => u32le(n).reverse();
const pad = (n) => new Array(n).fill(0);

test('Taxa de amostragem vem do cabeçalho de cada formato', () => {
  const wav = [...ascii('RIFF'), ...pad(4), ...ascii('WAVE'), ...ascii('LIST'), ...u32le(3), 1, 2, 3, 0,
    ...ascii('fmt '), ...u32le(16), 1, 0, 2, 0, ...u32le(96000), ...pad(20)];
  assert.equal(Core.fileSampleRate(Uint8Array.from(wav)), 96000);

  const flac = [...ascii('fLaC'), 0, 0, 0, 34, ...pad(10), 0x0B, 0xB8, 0x00, ...pad(20)];
  assert.equal(Core.fileSampleRate(Uint8Array.from(flac)), 48000);

  const ogg = (packet) => Uint8Array.from([...ascii('OggS'), ...pad(22), 1, 30, ...packet, ...pad(20)]);
  assert.equal(Core.fileSampleRate(ogg(ascii('OpusHead'))), 48000);
  assert.equal(Core.fileSampleRate(ogg([1, ...ascii('vorbis'), ...pad(4), 2, ...u32le(44100)])), 44100);

  const webm = [0x1A, 0x45, 0xDF, 0xA3, ...pad(30), 0xB5, 0x84, 0x47, 0x2C, 0x44, 0x00, ...pad(20)];
  assert.equal(Core.fileSampleRate(Uint8Array.from(webm)), 44100);
  assert.equal(Core.fileSampleRate(Uint8Array.from([...webm.slice(0, 40), ...ascii('A_OPUS'), ...pad(20)])), 48000);

  const mp4 = (hz) => Uint8Array.from([...u32be(16), ...ascii('ftyp'), ...pad(8), ...u32be(200), ...ascii('moov'),
    ...pad(20), ...ascii('mp4a'), ...pad(24), hz >> 8, hz & 255, 0, 0, ...pad(140)]);
  assert.equal(Core.fileSampleRate(mp4(44100)), 44100);
  assert.equal(Core.fileSampleRate(mp4(22050)), 0, 'HE-AAC pode ter o dobro da taxa anunciada');
});

test('MP3 só vale com dois quadros seguidos', () => {
  // MPEG 1 camada 3, 128 kbps, 48 kHz: quadro de 384 bytes.
  const frame = [0xFF, 0xFB, 0x94, 0x00, ...pad(380)];
  const id3 = [...ascii('ID3'), 4, 0, 0, 0, 0, 0, 20, ...pad(20)];
  assert.equal(Core.fileSampleRate(Uint8Array.from([...id3, ...frame, ...frame])), 48000);
  assert.equal(Core.fileSampleRate(Uint8Array.from([...frame, ...pad(400)])), 0);
});

test('Arquivo cortado, vazio ou desconhecido não quebra', () => {
  for (const bytes of [[], [1, 2, 3], ascii('RIFF'), ascii('fLaC'), [...pad(4), ...ascii('ftyp')], [0x1A, 0x45, 0xDF, 0xA3], ascii('texto qualquer sem áudio')]) {
    assert.equal(Core.fileSampleRate(Uint8Array.from(bytes)), 0);
  }
});

test('Plano de exportação junta velocidade, taxa, trecho e eco', () => {
  const base = { duration: 10, sourceRate: 44100, channels: 1, rate: 125, sampleRate: 48000 };
  assert.deepEqual(Core.exportPlan(base), { from: 0, step: (1.25 * 44100) / 48000, body: 384000, frames: 384000, channels: 1 });
  const part = Core.exportPlan({ ...base, region: { start: 2, end: 7 }, reverb: 30 });
  assert.equal(part.from, 88200);
  assert.equal(part.body, 192000);
  assert.equal(part.frames, 192000 + Math.round(Core.REVERB_SECONDS * 48000));
  assert.equal(part.channels, 2);
});

test('{data} usa o dia local', () => {
  const late = new Date(2026, 11, 25, 22, 30);
  assert.equal(Core.outName('{data}', { name: 'a.wav', rate: 100, sampleRate: 48000, date: late }), '2026-12-25.wav');
  assert.equal(Core.outName('{nome}', { name: 'a.wav', rate: 100, sampleRate: 48000, date: late, format: 'm4a' }), 'a.m4a');
});

const run = (gen) => { let r = gen.next(); while (!r.done) r = gen.next(); return r.value; };
const tone = (hz, rate, seconds) => Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
/* Nível de uma frequência, em dB, medido no meio do sinal. */
function level(data, hz, rate) {
  const n = 8192, at = (data.length - n) >> 1;
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    re += data[at + i] * w * Math.cos((2 * Math.PI * hz * i) / rate);
    im += data[at + i] * w * Math.sin((2 * Math.PI * hz * i) / rate);
  }
  return 20 * Math.log10(Math.max(1e-12, (4 * Math.hypot(re, im)) / n));
}

test('Exportar em outra velocidade não cria frequências nem abafa os agudos', () => {
  const sr = 44100;
  const slow = run(Core.resampleGen(tone(10000, sr, 1), 0, 0.75, Math.ceil(sr / 0.75)));
  assert.ok(Math.abs(level(slow, 7500, sr)) < 0.1, `7,5 kHz a ${level(slow, 7500, sr)} dB`);
  assert.ok(level(slow, 14550, sr) < -80);
  // 18 kHz a 150% vira 27 kHz, que não cabe no arquivo: precisa sumir.
  const fast = run(Core.resampleGen(tone(18000, sr, 1), 0, 1.5, Math.ceil(sr / 1.5)));
  assert.ok(fast.subarray(200, fast.length - 200).every((v) => Math.abs(v) < 1e-3));
});

test('A troca de taxa começa no ponto pedido e aceita as bordas do áudio', () => {
  const ramp = Float32Array.from({ length: 4000 }, (_, i) => i / 4000);
  const out = run(Core.resampleGen(ramp, 1000, 0.5, 200));
  assert.ok(Math.abs(out[0] - 0.25) < 1e-3);
  assert.ok(Math.abs(out[100] - 1050 / 4000) < 1e-3);
  assert.ok(run(Core.resampleGen(ramp, 3990, 2, 50)).every(Number.isFinite));
});

test('o M4A só usa as amostragens que o AAC aceita em qualquer navegador', () => {
  assert.equal(Core.outSampleRate('source', 44100, 'm4a'), 44100);
  assert.equal(Core.outSampleRate('source', 48000, 'm4a'), 48000);
  assert.equal(Core.outSampleRate('source', 22050, 'm4a'), 44100);
  assert.equal(Core.outSampleRate('source', 32000, 'm4a'), 48000);
  assert.equal(Core.outSampleRate('96000', 44100, 'm4a'), 48000);
  assert.equal(Core.outSampleRate('96000', 44100, 'wav'), 96000);
});

test('o ganho do M4A segue a normalização e nunca deixa o pico passar do teto', () => {
  const loud = [new Float32Array([0.5, -1.6]), new Float32Array([0.2, 0.1])];
  const quiet = [new Float32Array([0.25, -0.5])];
  assert.ok(Math.abs(Core.exportGain(loud, {}) * 1.6 - Core.M4A_CEILING) < 1e-6);
  assert.equal(Core.exportGain(quiet, {}), 1);
  assert.ok(Math.abs(Core.exportGain(quiet, { normalize: true, ceiling: -6 }) - 10 ** (-6 / 20) / 0.5) < 1e-6);
  assert.equal(Core.exportGain([new Float32Array(4)], { normalize: true, ceiling: 0 }), 1);
});
