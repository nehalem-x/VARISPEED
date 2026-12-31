'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { join } = require('node:path');
const Core = require('../core.js');
const Orbit = require('../lyrics-orbit.js');
const read = (name) => readFileSync(join(__dirname, '..', name), 'utf8');

test('a onda com zoom segue a música sem pular, em qualquer taxa de quadros', () => {
  const run = (fps) => {
    let s = { view: 0, speed: 0 }, biggest = 0;
    for (let i = 0; i < 4 * fps; i++) {
      const before = s.view;
      s = Core.followView(s, 40 + i / fps, 1 / fps);
      biggest = Math.max(biggest, (s.view - before) * fps);
    }
    return { end: s.view, biggest };
  };
  const slow = run(60), fast = run(144);
  assert.ok(Math.abs(slow.end - fast.end) < 0.05, `${slow.end} e ${fast.end}`);
  assert.ok(Math.abs(slow.end - 44) < 0.5, 'chega perto da música');
  // Um pulo num quadro só daria 40 s em 1/60 s: 2400 por segundo.
  assert.ok(slow.biggest < 130, String(slow.biggest));
  const first = Core.followView({ view: 0, speed: 0 }, 40, 1 / 60);
  assert.ok(first.view < 0.6, 'parte devagar');
});

test('a busca das Configurações aceita palavras em qualquer ordem e sem acento', () => {
  assert.ok(Core.hasWords('MINIMA velocidade', 'Velocidade Velocidade mínima'));
  assert.ok(Core.hasWords('part', 'Tamanho das partículas'));
  assert.ok(!Core.hasWords('tema azul', 'Interface Tema claro escuro'));
  assert.ok(!Core.hasWords('tema', 'Sistema'), 'vale o começo da palavra');
  assert.ok(Core.hasWords('yt-dlp', 'atualizar yt-dlp'));
  assert.ok(!Core.hasWords('   ', 'qualquer texto'), 'busca vazia não acha nada');
});

test('cada campo das Configurações tem ajuda e opções com nome curto', () => {
  const sandbox = {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, getElementById: () => null },
    addEventListener() {}, setTimeout, clearTimeout, console,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${read('settings.js')};window.__s = Settings`, sandbox);
  const settings = read('settings.js'), S = sandbox.__s;
  const fields = S.GROUPS.flatMap((g) => g.fields || []);
  assert.ok(fields.length > 40);
  for (const f of fields) {
    assert.ok(f.help || settings.includes(`'${f.k}': '`), `${f.k} sem ajuda`);
    if (f.seg) {
      assert.ok(f.opts.length <= 4, `${f.k}: opções demais para ficarem à vista`);
      assert.ok(f.opts.every(([, label]) => label.length <= 11), `${f.k}: nome longo demais`);
    }
  }
  // Ajustes que só valem para um desenho saem da lista dos outros.
  const only = (k, kind) => fields.find((f) => f.k === k).only((key) => (key === 'scope.visualizer' ? kind : true));
  assert.ok(only('scope.mode', 'waveform') && !only('scope.mode', 'sand'));
});

test('o zoom da roda acompanha o tamanho do gesto', () => {
  const notch = Core.wheelZoom({ deltaY: -100, deltaMode: 0 });
  assert.ok(notch > 1.15 && notch < 1.25, 'um clique da roda continua perto de 1,2x');
  assert.ok(Math.abs(Core.wheelZoom({ deltaY: -3, deltaMode: 1 }) - notch) < 0.01, 'linhas valem o mesmo que pixels');
  assert.equal(Core.wheelZoom({ deltaY: 0, deltaMode: 0 }), 1, 'rolar para o lado não muda o zoom');
  let pinch = 1;
  for (let i = 0; i < 25; i++) pinch *= Core.wheelZoom({ deltaY: -4, deltaMode: 0 });
  assert.ok(pinch < 1.3, `um gesto leve de pinça fica leve: ${pinch}`);
  assert.ok(Math.abs(notch * Core.wheelZoom({ deltaY: 100, deltaMode: 0 }) - 1) < 1e-9, 'ida e volta se anulam');
});

test('o reverb tem o mesmo brilho em qualquer taxa de amostragem', () => {
  const level = (x, sr, lo, hi) => {
    let sum = 0;
    for (let f = lo; f < hi; f += (hi - lo) / 24) {
      let re = 0, im = 0;
      for (let i = 0; i < x.length; i++) { const w = (2 * Math.PI * f * i) / sr; re += x[i] * Math.cos(w); im += x[i] * Math.sin(w); }
      sum += re * re + im * im;
    }
    return sum;
  };
  const tilt = (sr) => {
    const x = Core.reverbImpulse(sr, 0, 0.6);
    return 10 * Math.log10(level(x, sr, 8000, 12000) / level(x, sr, 200, 1000));
  };
  const a = tilt(48000), b = tilt(96000);
  assert.ok(Math.abs(a - b) < 1.5, `${a.toFixed(1)} dB e ${b.toFixed(1)} dB`);
});

test('com efeito ligado, áudio de vários canais sai em estéreo', () => {
  const base = { duration: 1, sourceRate: 48000, channels: 6, rate: 100, sampleRate: 48000 };
  assert.equal(Core.exportPlan(base).channels, 6);
  for (const effect of ['reverb', 'bass', 'spin']) assert.equal(Core.exportPlan({ ...base, [effect]: 40 }).channels, 2, effect);
  assert.equal(Core.exportPlan({ ...base, channels: 1, bass: 40 }).channels, 1);
});

test('pausada, uma busca pequena para trás leva o relógio da letra junto', () => {
  const clock = Orbit.createClock();
  for (let i = 0; i < 60; i++) clock(20 + i / 60, i / 60, 1, true);
  assert.ok(Math.abs(clock(20.7, 1.1, 1, false) - 20.7) < 1e-9);
});

test('o rastro do vectorscope dura o mesmo tempo em 60 e em 144 Hz', () => {
  const window = {};
  vm.runInNewContext(read('scope-view.js'), { window: Object.assign(window, { VarispeedCore: Core }), getComputedStyle: () => ({ getPropertyValue: () => '#fff' }) });
  const left = (fps) => {
    let light = 1, alpha = 0;
    const ctx = new Proxy({ set fillStyle(v) { alpha = Number(/rgba\(0,0,0,([\d.e-]+)\)/.exec(v)?.[1]) || 0; }, fillRect() { if (alpha) light *= 1 - alpha; alpha = 0; } }, { get: (t, k) => t[k] ?? (() => {}), set: (t, k, v) => { if (k === 'fillStyle') t.fillStyle = v; return true; } });
    const canvas = { getContext: () => ctx, ownerDocument: { documentElement: {}, defaultView: { devicePixelRatio: 1 } }, getBoundingClientRect: () => ({ width: 200, height: 100 }) };
    const view = window.ScopeView.create(canvas);
    view.resize(true);
    const stereo = { left: new Float32Array(64).fill(0.2), right: new Float32Array(64).fill(0.1) };
    light = 1;
    for (let i = 0; i < fps * 0.3; i++) view.render({ state: 'live', stereo, ts: 1000 + i * 1000 / fps }, { visualizer: 'vectorscope', gain: 1, vectorTrail: 0.88, vectorSize: 1, vectorDensity: 1 });
    return light;
  };
  const slow = left(60), fast = left(144);
  assert.ok(slow > 0.05 && slow < 0.2, String(slow));
  assert.ok(Math.abs(slow - fast) < 0.03, `${slow} e ${fast}`);
});

test('escolher animações completas vale mais que o Windows sem animações', () => {
  const css = read('styles.css');
  const blocks = css.split('@media (prefers-reduced-motion: reduce) {').slice(1);
  assert.ok(blocks.length >= 9);
  for (const block of blocks) assert.match(block, /^\s*:where\(:root:not\(\[data-motion='full'\]\)\) /);
});

test('atalhos e colar não agem atrás de um diálogo, e o áudio que estoura é protegido', () => {
  const app = read('app.js');
  assert.match(app, /if \(e\.defaultPrevented \|\| dialogOpen\(\)\) return;/);
  assert.match(app, /protect: hasEffects\(\) \|\| plan\.step !== 1/);
});
