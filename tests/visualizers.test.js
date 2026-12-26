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

/* ── som dividido em faixas, para cordilheira, ferrofluido, lago e revoada ── */
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

test('faixas: grave cai no começo da lista e agudo no fim', () => {
  const top = (hz) => { const b = Core.soundBands(spectrum(hz), 48000); return b.indexOf(Math.max(...b)); };
  assert.ok(top(80) < top(440) && top(440) < top(5000));
  assert.ok(Core.soundBands(new Uint8Array(1024), 48000).every((v) => v === 0));
});

test('batida: conta o golpe, não o som contínuo', () => {
  const ear = Core.createEar();
  const quiet = new Uint8Array(1024), kick = spectrum(70);
  let sound, ts = 0;
  for (let i = 0; i < 300; i++) sound = ear.hear(i % 30 < 4 ? kick : quiet, 48000, ts += 16.7);
  assert.ok(sound.beats >= 8 && sound.beats <= 11, `${sound.beats} em 10 golpes`);
  assert.ok(sound.hit > 0 && sound.hit <= 1);
  const steady = Core.createEar();
  for (let i = 0; i < 300; i++) sound = steady.hear(kick, 48000, ts += 16.7);
  assert.ok(sound.beats <= 1, `${sound.beats} em som contínuo`);
});

/* O que o analisador do navegador entrega: magnitude suavizada por chamada e
   escrita em decibéis. O grave contínuo e o bumbo dividem as mesmas faixas. */
function mixBeats({ bass, kick, noise }, fps, seconds = 12, every = 0.5) {
  const ear = Core.createEar(), smooth = new Float32Array(1024), bins = new Uint8Array(1024);
  let seed = 1, sound;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps, since = t % every;
    for (let k = 0; k < 1024; k++) {
      const near = (at, wide) => Math.exp(-(((k - at) / wide) ** 2));
      const now = 0.42 * (bass * near(4, 1.2) + kick * Math.exp(-since / 0.09) * near(2.6, 1.3)) + noise * 0.03 * random();
      smooth[k] = smooth[k] * 0.55 + now * 0.45;
      bins[k] = Math.max(0, Math.min(255, ((20 * Math.log10(smooth[k] + 1e-9) + 85) / 75) * 255));
    }
    sound = ear.hear(bins, 48000, t * 1000);
  }
  return sound.beats;
}
for (const fps of [30, 60, 144]) {
  test(`batida: bumbo por cima de um baixo contínuo, a ${fps} quadros`, () => {
    for (const mix of [{ bass: 0, kick: 0.8, noise: 0.005 }, { bass: 0.2, kick: 0.7, noise: 0.05 }, { bass: 0.3, kick: 0.5, noise: 0.15 }]) {
      const beats = mixBeats(mix, fps);
      assert.ok(beats >= 21 && beats <= 25, `${beats} em 24 golpes, ${JSON.stringify(mix)}`);
    }
    const none = mixBeats({ bass: 0.4, kick: 0, noise: 0.4 }, fps);
    assert.ok(none <= 1, `${none} sem golpe nenhum`);
  });
}

test('música gravada baixo mexe quase tanto quanto a alta', () => {
  const run = (scale) => {
    const ear = Core.createEar();
    const bins = spectrum(200).map((v) => v * scale);
    let sound;
    for (let i = 0; i < 600; i++) sound = ear.hear(bins, 48000, i * 16.7);
    return Math.max(...sound.bands);
  };
  assert.ok(run(0.5) > run(1) * 0.75);
});

test('silêncio não vira ruído ampliado', () => {
  const ear = Core.createEar();
  let sound;
  for (let i = 0; i < 6000; i++) sound = ear.hear(new Uint8Array(1024).fill(6), 48000, i * 16.7);
  assert.ok(sound.level < 0.1, String(sound.level));
  assert.equal(sound.beats, 0);
});

/* Tela falsa: guarda o que foi desenhado e recusa número inválido. */
function paper() {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : (...args) => {
      for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${String(k)}(${args})`);
      calls.push([k, ...args]);
    }),
    set: (t, k, v) => { if (typeof v === 'number') assert.ok(Number.isFinite(v), `${String(k)} = ${v}`); t[k] = v; return true; },
  });
  return { ctx, calls };
}
const context = { window: { VarispeedCore: Core }, Math };
vm.runInNewContext(readFileSync(join(__dirname, '../visualizers.js'), 'utf8'), context);
const shapes = context.window.Visualizers;
const opts = { gain: 1.12, vectorSize: 1.15, vectorDensity: 1 };
const play = (shape, frames, w = 640, h = 360, extra = {}) => {
  const ear = Core.createEar();
  let last;
  for (let i = 0; i < frames; i++) {
    const sound = ear.hear(spectrum(i % 30 < 5 ? 70 : 900), 48000, i * 16.7);
    last = paper();
    shape.draw(last.ctx, w, h, { state: 'live', ts: i * 16.7, sound }, '#fff', { ...opts, ...extra }, false);
  }
  return { ts: frames * 16.7, calls: last.calls };
};

for (const name of ['ridge', 'fluid', 'lake', 'flock']) {
  test(`${name}: desenha do cabeçalho à tela cheia sem número inválido`, () => {
    for (const [w, h] of [[8, 6], [106, 28], [390, 700], [1920, 1080]]) assert.ok(play(shapes[name](), 40, w, h).calls.length > 5, `${w}x${h}`);
  });

  test(`${name}: pausado, fica parado e volta igual depois de redesenhar`, () => {
    const shape = shapes[name]();
    const { ts } = play(shape, 60);
    const still = (at) => { const p = paper(); shape.draw(p.ctx, 640, 360, { state: 'ready', ts: at, sound: null }, '#fff', opts, true); return p.calls; };
    const first = still(ts);
    assert.ok(first.length > 5);
    assert.deepEqual(still(ts + 5000), first);
    const idle = paper();
    shape.draw(idle.ctx, 640, 360, { state: 'ready', ts, sound: null }, '#fff', opts, false);
    assert.equal(idle.calls.length, 0); // sem pedido, não gasta processamento
  });

  test(`${name}: aberto pausado, antes de tocar, já mostra alguma coisa`, () => {
    const p = paper();
    shapes[name]().draw(p.ctx, 640, 360, { state: 'ready', ts: 0, sound: null }, '#fff', opts, true);
    assert.ok(p.calls.length > 5);
  });

  test(`${name}: aguenta mudar de tamanho e um relógio que volta`, () => {
    const shape = shapes[name]();
    play(shape, 30);
    assert.ok(play(shape, 30, 1200, 300).calls.length > 5);
    assert.ok(play(shape, 30, 300, 900).calls.length > 5);
  });

  test(`${name}: aberto com a música já pausada, mostra o último som em vez do repouso`, () => {
    const ear = Core.createEar();
    let sound;
    for (let i = 0; i < 60; i++) sound = ear.hear(spectrum(i % 30 < 5 ? 70 : 900), 48000, i * 16.7);
    const seen = (held) => {
      const p = paper();
      shapes[name]().draw(p.ctx, 640, 360, { state: 'ready', ts: 9000, sound: held }, '#fff', opts, true);
      return JSON.stringify(p.calls);
    };
    assert.notEqual(seen(sound), seen(null));
  });

  test(`${name}: o ganho muda o desenho em toda a faixa`, () => {
    const at = (gain) => JSON.stringify(play(shapes[name](), 40, 640, 360, { gain }).calls);
    // A sorte entra no desenho; só a semente igual deixa comparar.
    const steady = (gain) => { const real = Math.random; Math.random = () => 0.5; try { return at(gain); } finally { Math.random = real; } };
    assert.notEqual(steady(0.5), steady(1.12));
    assert.notEqual(steady(2), steady(3));
  });
}

test('toda visualização das Configurações existe e tem nome no app', () => {
  const read = (f) => readFileSync(join(__dirname, '..', f), 'utf8');
  const settings = read('settings.js'), app = read('app.js');
  const block = settings.slice(settings.indexOf("k: 'scope.visualizer'"));
  const ids = [...block.slice(0, block.indexOf('off:')).matchAll(/\['(\w+)', '/g)].map((m) => m[1]);
  assert.equal(ids.length, 8);
  const names = app.slice(app.indexOf('const VISUALIZERS'), app.indexOf('function visualizerName'));
  for (const id of ids) {
    assert.ok(names.includes(`['${id}', '`), `sem nome: ${id}`);
    assert.ok(['vectorscope', 'waveform'].includes(id) || typeof shapes[id] === 'function', `sem desenho: ${id}`);
  }
});

for (const name of ['sand', 'lake', 'flock']) {
  test(`${name}: a densidade muda o desenho em toda a faixa`, () => {
    const count = (vectorDensity) => {
      const p = paper();
      shapes[name]().draw(p.ctx, 1920, 1080, { state: 'ready', ts: 0, sound: null }, '#fff', { ...opts, vectorDensity }, true);
      return p.calls.length;
    };
    for (const [less, more] of [[0.5, 1], [1, 1.5], [1.5, 2]]) assert.ok(count(more) > count(less), `${less} e ${more}`);
  });
}

test('cordilheira no cabeçalho: as linhas andam, não pulam', () => {
  const shape = shapes.ridge(), ear = Core.createEar();
  let before = null, jumps = 0;
  for (let i = 0; i < 240; i++) {
    const sound = ear.hear(spectrum(i % 30 < 5 ? 70 : 900), 48000, i * 16.7);
    const p = paper();
    shape.draw(p.ctx, 106, 28, { state: 'live', ts: i * 16.7, sound }, '#fff', opts, false);
    // Pico de cada linha, da mais distante à mais próxima.
    const lines = [];
    let top = null;
    for (const [call, , , , y] of p.calls) {
      if (call === 'beginPath') top = 1e9;
      if (call === 'quadraticCurveTo') top = Math.min(top, y);
      if (call === 'stroke') lines.push(top);
    }
    // Quando nasce uma linha, a anterior passa a ser a seguinte.
    if (before && i > 120) {
      const same = Math.max(...lines.slice(0, -1).map((y, k) => Math.abs(y - before[k])));
      const moved = Math.max(...lines.slice(0, -2).map((y, k) => Math.abs(y - before[k + 1])));
      if (Math.min(same, moved) > 1.5) jumps++;
    }
    before = lines;
  }
  assert.equal(jumps, 0);
});

test('o app entrega o som aos quatro desenhos, inclusive na janela separada', () => {
  const read = (f) => readFileSync(join(__dirname, '..', f), 'utf8');
  const hearing = read('app.js').match(/const HEARING = \[(.*?)\]/)[1];
  for (const id of ['ridge', 'fluid', 'lake', 'flock']) assert.ok(hearing.includes(`'${id}'`), id);
  assert.match(read('scope-win.js'), /sound: d\.sound/);
});
