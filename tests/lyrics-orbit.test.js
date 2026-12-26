const test = require('node:test');
const assert = require('node:assert/strict');
const O = require('../lyrics-orbit.js');

const RATE = 44100;
/* Um bumbo a cada meio segundo, sobre um tom contínuo opcional. */
function drums({ seconds = 12, tone = 0, every = 0.5, from = 2 } = {}) {
  const data = new Float32Array(seconds * RATE);
  for (let i = 0; i < data.length; i++) {
    const t = i / RATE, beat = (t - from) % every;
    data[i] = tone * Math.sin(2 * Math.PI * 440 * t);
    if (t >= from && every) data[i] += 0.8 * Math.sin(2 * Math.PI * 60 * beat) * Math.exp(-beat * 12);
  }
  return data;
}
function track(...channels) {
  const made = O.createTrack({ length: channels[0].length, sampleRate: RATE, channels });
  while (!made.done) made.work(3);
  return made;
}
const speed = (made, t) => (made.at(t + 0.01).phase - made.at(t - 0.01).phase) / 0.02;

test('as linhas giram sempre no mesmo sentido e aceleram na batida', () => {
  const made = track(drums());
  for (let t = 0.1; t < 11.9; t += 0.02) assert.ok(speed(made, t) > 0.1, `parou em ${t}`);
  const beats = [4, 4.5, 5, 5.5, 6].map((t) => speed(made, t + 0.03));
  const between = [4.4, 4.9, 5.4, 5.9].map((t) => speed(made, t));
  assert.ok(Math.min(...beats) > Math.max(...between) * 1.5, `${beats} ${between}`);
});

test('a velocidade sobe e desce sem tranco', () => {
  const made = track(drums({ tone: 0.2 }));
  let before = speed(made, 1);
  for (let t = 1; t < 11.9; t += 1 / 60) {
    const now = speed(made, t);
    assert.ok(Math.abs(now - before) < 0.9, `salto de ${now - before} em ${t}`);
    before = now;
  }
});

test('silêncio e som contínuo não contam como batida', () => {
  const quiet = track(new Float32Array(RATE * 4));
  const hum = track(drums({ seconds: 6, tone: 0.4, every: 0 }));
  assert.equal(quiet.at(3).push, 0);
  assert.equal(quiet.at(3).low, 0);
  assert.ok(hum.at(4).push < 0.02);
  assert.ok(hum.at(4).phase > hum.at(3).phase);
});

test('o resultado não depende do tamanho dos pedaços nem do volume da gravação', () => {
  const data = drums({ tone: 0.1 });
  const small = O.createTrack({ length: data.length, sampleRate: RATE, channels: [data] });
  assert.equal(small.at(1), null);
  small.work(0.7);
  assert.ok(small.at(0.5));
  assert.equal(small.at(5), null);
  while (!small.done) small.work(0.37);
  const whole = track(data);
  const soft = track(data.map((v) => v * 0.25));
  for (const t of [0, 1.234, 5, 11.99, 50]) assert.deepEqual(small.at(t), whole.at(t));
  assert.ok(Math.abs(soft.at(8).phase - whole.at(8).phase) < 0.6);
});

test('as linhas entram e saem aos poucos e já sumiram quando a voz chega', () => {
  const show = (age, left) => O.presence(age, left);
  assert.equal(show(0, 9), 0);
  assert.ok(show(0.5, 9) > 0.1 && show(0.5, 9) < 0.7);
  assert.equal(show(3, 9), 1);
  assert.ok(show(3, 1) < 1 && show(3, 1) > 0);
  assert.equal(show(3, 0.55), 0);
  assert.equal(show(9, Infinity), 1);
});

test('o relógio de tela acompanha o som sem repetir os trancos dele', () => {
  const clock = O.createClock();
  let shown = clock(10, 0, 1, true), last = null;
  for (let i = 1; i < 240; i++) {
    const heard = 10 + i / 60 + (i % 3 ? 0.012 : -0.008);
    const next = clock(heard, i / 60, 1, true);
    if (i > 30) assert.ok(next - shown > 0.012 && next - shown < 0.021, `passo ${next - shown}`);
    assert.ok(Math.abs(next - heard) < 0.06);
    shown = next;
  }
  assert.equal(clock(60, 4.01, 1, true), 60);
  // Som que para de uma vez: o relógio assenta sem voltar.
  last = 60;
  for (let i = 0; i < 120; i++) {
    const next = clock(60, 4.02 + i / 60, 1, false);
    assert.ok(next >= last);
    last = next;
  }
  assert.ok(last - 60 < 0.16);
});

/* Roda a tela por um tempo. moves: { segundo: função(estado) } mexe na música no caminho. */
function watch(made, { from = 0, end = 12, seconds = 6, moves = {} }) {
  const view = O.createView(), out = [];
  const st = { time: from, rate: 1, playing: true, offset: 0, made };
  for (let i = 0; i < seconds * 60; i++) {
    const now = i / 60;
    moves[now]?.(st);
    const shown = view(now, { heard: st.time, rate: st.rate, playing: st.playing, offset: st.offset, row: { t: 0, end } }, (t) => st.made.at(t));
    out.push({ now, ...shown });
    if (st.playing) st.time += st.rate / 60;
  }
  return out;
}
function smooth(frames, what, pace = 1) {
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1], b = frames[i];
    assert.ok(Math.abs(b.show - a.show) < 0.06, `${what}: brilho salta de ${a.show} para ${b.show} em ${b.now}`);
    if (!a.sound || !b.sound) { assert.ok(a.show < 0.06 && b.show < 0.06, `${what}: some de uma vez em ${b.now}`); continue; }
    const turn = b.sound.phase - a.sound.phase;
    assert.ok(turn > -1e-9 && turn < 0.2 * pace, `${what}: giro de ${turn} em ${b.now}`);
    for (const key of ['push', 'low', 'mid', 'high']) assert.ok(Math.abs(b.sound[key] - a.sound[key]) < 0.2 * pace, `${what}: ${key} salta em ${b.now}`);
  }
}

test('buscar, repetir, mudar a velocidade ou o tempo da letra não faz a fita saltar', () => {
  const made = track(drums({ tone: 0.2 }));
  smooth(watch(made, {}), 'tocar');
  smooth(watch(made, { moves: { 3: (st) => { st.time = 8; }, 4: (st) => { st.time = 1; } } }), 'buscar');
  smooth(watch(made, { moves: { 3: (st) => { st.time = 11.6; } } }), 'buscar o fim');
  smooth(watch(made, { from: 4, moves: { 1: (st) => { st.time = 4; }, 2: (st) => { st.time = 4; }, 3: (st) => { st.time = 4; } } }), 'repetir');
  smooth(watch(made, { moves: { 1: (st) => { st.rate = 2; }, 2: (st) => { st.rate = 0.5; } } }), 'velocidade', 2);
  smooth(watch(made, { from: 8, moves: { 2: (st) => { st.offset = 0.25; }, 2.5: (st) => { st.offset = 0.75; } } }), 'tempo da letra');
  smooth(watch(made, { moves: { 3: (st) => { st.playing = false; }, 4: (st) => { st.playing = true; } } }), 'pausar');
});

test('num ponto da música ainda não lido, a fita some e volta aos poucos', () => {
  const data = drums({ tone: 0.2 });
  const made = O.createTrack({ length: data.length, sampleRate: RATE, channels: [data] });
  made.work(4);
  const frames = watch(made, { moves: { 2: (st) => { st.time = 6; }, 4: () => { while (!made.done) made.work(5); } } });
  smooth(frames, 'esperar a leitura');
  assert.ok(frames[60 * 3.8].show < 0.01);
  assert.ok(frames.at(-1).show > 0.95);
});

test('nenhuma linha encosta nos pontos, nem na batida mais forte', () => {
  const half = 0.17 + 0.58;
  for (let n = 0; n < 200; n++) {
    const loud = { phase: n * 0.37, push: 1, low: 1, mid: 1, high: 1 };
    for (let i = 0; i < O.THREADS; i++) for (let j = 0; j < 90; j++) {
      const [x, y] = O.point(i, j / 90 * Math.PI * 2, loud);
      const near = Math.hypot(Math.max(0, Math.abs(x) - 0.58), y);
      assert.ok(near > 0.17 + 0.06, `linha ${i} a ${near}`);
      assert.ok(Math.abs(x) < O.REACH.x && Math.abs(y) < O.REACH.y, `fora do quadro: ${x} ${y}`);
    }
  }
  assert.ok(O.REACH.x > half);
});
