'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const V = require('../video-model.js');

test('o corte respeita a música e o tempo do vídeo', () => {
  assert.deepEqual(V.fitClip(10, 40, 200), { start: 10, end: 40 });
  assert.deepEqual(V.fitClip(190, 220, 200), { start: 170, end: 200 });
  assert.deepEqual(V.fitClip(10, 10.5, 200), { start: 10, end: 13 });
  assert.deepEqual(V.fitClip(0, 200, 200), { start: 0, end: 90 });
  // Em 50%, 45 s de música já são 90 s de vídeo.
  assert.deepEqual(V.fitClip(0, 200, 200, 0.5), { start: 0, end: 45 });
  assert.deepEqual(V.fitClip(0, 5, 2), { start: 0, end: 2 });
  assert.equal(V.span({ start: 10, end: 25 }, 0.5), 30);
});

test('arrastar uma ponta deixa a outra parada até o limite', () => {
  const clip = { start: 50, end: 80 };
  assert.deepEqual(V.dragClip(clip, 'start', 60, 200), { start: 60, end: 80 });
  assert.deepEqual(V.dragClip(clip, 'start', 79, 200), { start: 79, end: 82 });
  assert.deepEqual(V.dragClip(clip, 'end', 40, 200), { start: 37, end: 40 });
  assert.deepEqual(V.dragClip(clip, 'end', 190, 200), { start: 100, end: 190 });
  assert.deepEqual(V.dragClip(clip, 'end', 300, 200), { start: 110, end: 200 });
  assert.deepEqual(V.dragClip(clip, 'move', 190, 200), { start: 170, end: 200 });
  assert.deepEqual(V.dragClip(clip, 'start', -5, 200), { start: 0, end: 80 });
});

test('o corte gruda no começo das linhas', () => {
  const marks = [6, 9, 14, 21, 34, 41];
  assert.equal(V.snap(13.7, marks, 0.5), 14);
  assert.equal(V.snap(12, marks, 0.5), 12);
  assert.deepEqual(V.firstClip(10, marks, 90), { start: 9, end: 41 });
  assert.deepEqual(V.firstClip(2, marks, 90), { start: 6, end: 34 });
  assert.deepEqual(V.firstClip(2, [], 90), { start: 0, end: 30 });
  assert.deepEqual(V.firstClip(41, marks, 60), { start: 41, end: 60 });
});

test('o movimento das letras é sempre o mesmo e termina parado', () => {
  const glyphs = [...'uma frase, de teste'];
  const plan = V.glyphPlan(glyphs, { seed: 4, fit: 500 });
  assert.deepEqual(plan, V.glyphPlan(glyphs, { seed: 4, fit: 500 }));
  assert.notDeepEqual(plan, V.glyphPlan(glyphs, { seed: 5, fit: 500 }));
  assert.ok(plan.every((p, i) => !i || p.at > plan[i - 1].at));
  assert.ok(plan.at(-1).at < 500);
  assert.equal(V.glyphPose(plan[3], 0, -1).alpha, 0);
  const still = V.glyphPose(plan[3], 5000, -1);
  assert.deepEqual(Object.values(still).map((v) => v + 0), [1, 0, 0, 0, 1, 0]);
  assert.equal(V.glyphPose(plan[3], 5000, 900, { at: 100, dur: 200 }).alpha, 0);
  // Sem salto entre quadros vizinhos.
  let last = 0;
  for (let t = 0; t < 900; t += 4) {
    const { alpha } = V.glyphPose(plan[3], t, -1);
    assert.ok(alpha - last >= 0 && alpha - last < 0.2);
    last = alpha;
  }
});

test('as linhas ficam com larguras parecidas', () => {
  const lines = V.wrap([50, 50, 50, 50, 20], 10, 200);
  assert.deepEqual(lines.map((line) => line.items), [[0, 1], [2, 3, 4]]);
  assert.deepEqual(V.wrap([300], 10, 200).map((line) => line.items), [[0]]);
  assert.equal(V.wrap([10, 10], 10, 200).length, 1);
});

/* Lê as caixas de volta e confere se cada endereço aponta para a amostra certa. */
const HOLDS = new Set(['moov', 'trak', 'edts', 'mdia', 'minf', 'dinf', 'stbl']);
function read(bytes, from = 0, to = bytes.length) {
  const view = new DataView(bytes.buffer);
  const out = [];
  while (from < to) {
    const length = view.getUint32(from);
    assert.ok(length >= 8 && from + length <= to, 'caixa fora do lugar');
    const name = String.fromCharCode(...bytes.slice(from + 4, from + 8));
    out.push({ name, at: from + 8, body: bytes.slice(from + 8, from + length), inside: HOLDS.has(name) ? read(bytes, from + 8, from + length) : [] });
    from += length;
  }
  return out;
}
const find = (boxes, path) => path.split('/').reduce((list, name) => list.flatMap((b) => (Array.isArray(b.inside) ? b.inside : [])).filter((b) => b.name === name), [{ inside: boxes }]);
const words = (body, from = 0) => Array.from({ length: (body.length - from) >> 2 }, (_, i) => new DataView(body.buffer, body.byteOffset + from + i * 4).getUint32(0));

test('o MP4 tem o índice na frente e endereços certos', () => {
  const make = (n, base) => Array.from({ length: n }, (_, i) => ({ data: new Uint8Array(3 + (i % 5)).fill((base + i) % 251), key: i % 20 === 0 }));
  const video = { width: 1080, height: 1920, timescale: 30000, step: 1000, config: new Uint8Array([1, 100, 0, 40]), color: [1, 1, 1], samples: make(47, 1) };
  const audio = { channels: 2, timescale: 48000, step: 1024, skip: 1024, bitrate: 160000, config: new Uint8Array([0x11, 0x90]), samples: make(75, 90) };
  const parts = V.mp4({ video, audio, seconds: 47 / 30 });
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => { bytes.set(p, at); return at + p.length; }, 0);
  const boxes = read(bytes);
  assert.deepEqual(boxes.map((b) => b.name), ['ftyp', 'moov', 'mdat']);
  const tables = find(boxes, 'moov/trak/mdia/minf/stbl');
  [video, audio].forEach((track, i) => {
    const pick = (name) => tables[i].inside.find((b) => b.name === name)?.body;
    const sizes = words(pick('stsz'), 12), offsets = words(pick('stco'), 8), runs = words(pick('stsc'), 8);
    assert.deepEqual(sizes, track.samples.map((s) => s.data.length));
    assert.deepEqual(words(pick('stts'), 8), [track.samples.length, track.step]);
    let n = 0;
    offsets.forEach((offset, chunk) => {
      let count = 0;
      for (let r = 0; r < runs.length; r += 3) if (runs[r] <= chunk + 1) count = runs[r + 1];
      for (let k = 0; k < count; k++, n++) {
        assert.deepEqual(bytes.slice(offset, offset + sizes[n]), track.samples[n].data);
        offset += sizes[n];
      }
    });
    assert.equal(n, track.samples.length);
  });
  assert.deepEqual(words(tables[0].inside.find((b) => b.name === 'stss').body, 8), [1, 21, 41]);
  assert.deepEqual(words(find(boxes, 'moov/trak/edts/elst')[1].body, 4), [1, 1567, 1024, 0x10000]);
});

test('sem vídeo, o arquivo vira um M4A só com o som', () => {
  const samples = Array.from({ length: 60 }, (_, i) => ({ data: new Uint8Array(4 + (i % 3)).fill(i), key: true }));
  const parts = V.mp4({ audio: { channels: 1, timescale: 44100, step: 1024, skip: 0, bitrate: 192000, config: new Uint8Array([0x12, 0x08]), samples }, seconds: 60 * 1024 / 44100 });
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => { bytes.set(p, at); return at + p.length; }, 0);
  const boxes = read(bytes);
  assert.deepEqual(boxes.map((b) => b.name), ['ftyp', 'moov', 'mdat']);
  assert.equal(String.fromCharCode(...boxes[0].body.slice(0, 4)), 'M4A ');
  const [table, ...others] = find(boxes, 'moov/trak/mdia/minf/stbl');
  assert.equal(others.length, 0);
  const offset = words(table.inside.find((b) => b.name === 'stco').body, 8)[0];
  assert.deepEqual(bytes.slice(offset, offset + 4), samples[0].data);
});

test('o som vira estéreo sem perder a voz do canal central', () => {
  const one = (value) => new Float32Array([value]);
  const mix = (...values) => V.stereo(values.map(one)).map((data) => Math.round(data[0] * 1000) / 1000);
  assert.deepEqual(mix(0.5), [0.5, 0.5]);
  assert.deepEqual(mix(0.1, 0.2), [0.1, 0.2]);
  assert.deepEqual(mix(0.2, 0.4, 0.6, 0.8), [0.4, 0.6]);
  assert.deepEqual(mix(0.1, 0.2, 1, 0.9, 0, 0.1), [0.807, 0.978]);
});

test('a linha em que cada ponta do corte cai', () => {
  const lines = [{ at: 10, end: 14 }, { at: 14, end: 18 }, { at: 18, end: 25 }];
  assert.equal(V.edgeLine(lines, 'start', 5), null);
  assert.deepEqual(V.edgeLine(lines, 'start', 14), { i: 1, whole: true, past: false });
  assert.deepEqual(V.edgeLine(lines, 'start', 15), { i: 1, whole: false, past: false });
  assert.equal(V.edgeLine(lines, 'start', 40).past, true); // a voz já acabou
  // No fim, a linha que só começaria ali não conta.
  assert.deepEqual(V.edgeLine(lines, 'end', 18), { i: 1, whole: true, past: false });
  assert.deepEqual(V.edgeLine(lines, 'end', 18.3), { i: 1, whole: true, past: false });
  assert.deepEqual(V.edgeLine(lines, 'end', 20), { i: 2, whole: false, past: false });
});

test('marcar uma ponta vale dentro e fora do trecho', () => {
  const clip = { start: 10, end: 40 };
  assert.deepEqual(V.markClip(clip, 'start', 20, 200), { start: 20, end: 40 });
  assert.deepEqual(V.markClip(clip, 'start', 5, 200), { start: 5, end: 40 });
  assert.deepEqual(V.markClip(clip, 'start', 44, 200), { start: 44, end: 74 });
  assert.deepEqual(V.markClip(clip, 'end', 60, 200), { start: 10, end: 60 });
  assert.deepEqual(V.markClip(clip, 'end', 11, 200), { start: 10, end: 13 });
  assert.deepEqual(V.markClip({ start: 50, end: 80 }, 'end', 40, 200), { start: 10, end: 40 });
});

test('a janela do corte mostra o trecho com folga e cabe na música', () => {
  const clip = { start: 50, end: 80 };
  const view = V.viewClip(clip, 200);
  assert.ok(view.from < 50 && view.to > 80);
  assert.ok(V.viewHolds(view, clip, 200));
  assert.deepEqual(V.viewClip({ start: 0, end: 30 }, 200).from, 0);
  assert.deepEqual(V.viewClip({ start: 170, end: 200 }, 200).to, 200);
  assert.deepEqual(V.viewClip({ start: 0, end: 4 }, 4), { from: 0, to: 4 });
  assert.ok(!V.viewHolds(view, { start: 50, end: view.to + 1 }, 200));
  assert.ok(!V.viewHolds({ from: 0, to: 200 }, clip, 200)); // pequeno demais
});

test('ampliar mantém no lugar o instante embaixo do cursor', () => {
  const view = { from: 40, to: 80 };
  const near = V.zoomView(view, 0.5, 50, 200);
  assert.deepEqual(near, { from: 45, to: 65 });
  assert.equal((50 - near.from) / 20, (50 - view.from) / 40);
  assert.deepEqual(V.zoomView(view, 100, 50, 200), { from: 0, to: 200 });
  const min = V.zoomView(view, 0.001, 50, 200, 2);
  assert.ok(Math.abs(min.to - min.from - V.VIEW_MIN * 2) < 1e-9);
});

test('a onda ampliada não perde picos nem salta quando o detalhe muda', () => {
  const n = 4096, max = Float32Array.from({ length: n }, (_, i) => Math.abs(Math.sin(i * 7.3)) * 0.6);
  max[1000] = 1;
  const levels = V.peakLevels({ min: new Float32Array(n), max, n });
  assert.equal(levels.at(-1)[0], 1);
  const bars = (length) => V.waveBars({ levels, step: 0.05, view: { from: 40, to: 40 + length }, width: 600, fine: () => 0 });
  for (const length of [20, 47, 90, 164]) {
    assert.equal(Math.max(...bars(length).filter((bar) => bar.alpha === 1).map((bar) => bar.h)), 1, `pico em ${length} s`);
  }
  // Soma da tinta em passos pequenos de ampliação, passando por trocas de nível.
  const ink = (length) => bars(length).reduce((sum, bar) => sum + bar.h * bar.alpha, 0) / 600;
  for (let length = 12; length < 160; length *= 1.002) {
    assert.ok(Math.abs(ink(length * 1.002) - ink(length)) < 0.006, `salto em ${length.toFixed(1)} s`);
  }
});

test('com muita ampliação, a barra lê o áudio', () => {
  const levels = V.peakLevels({ min: [0, 0], max: [0.2, 0.2], n: 2 });
  const asked = [];
  V.waveBars({ levels, step: 1, view: { from: 0, to: 2 }, width: 600, fine: (from, to) => { asked.push(to - from); return 0.5; } });
  assert.ok(asked.length > 50 && asked.every((length) => length < 1));
});

test('o tempo que falta para o vídeo ficar pronto', () => {
  assert.equal(V.timeLeft(0.5, 0.5), null);
  assert.equal(V.timeLeft(5, 0.01), null);
  assert.equal(V.timeLeft(6, 0.5), 6);
  assert.equal(V.timeLeft(10, 0.3), 25);
  assert.equal(V.timeLeft(10, 1), 1);
});
