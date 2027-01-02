const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../lyrics-model.js');
const Mural = require('../lyrics-mural.js');

/* Medidas parecidas com as da fonte do app, em 100 px. */
const WIDE = { i: 26, l: 26, j: 28, t: 38, f: 36, r: 40, m: 90, w: 84, ' ': 28 };
const measure = (text) => ({ width: [...text].reduce((sum, char) => sum + (WIDE[char] ?? (/[\u3000-\u9fff]/.test(char) ? 100 : 60)), 0), actualBoundingBoxAscent: 72, actualBoundingBoxDescent: 18 });
const stamp = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;
/* Versos inventados: [texto, segundos por palavra, silêncio depois]. */
function song(verses, { words = true } = {}) {
  let t = 1;
  const text = verses.map(([line, step, rest]) => {
    const all = line.split(' '), from = t;
    const marked = all.map((word) => { const at = t; t += step * (0.6 + word.length / 12); return `<${stamp(at)}>${word}`; });
    const out = `[${stamp(from)}]${words ? `${marked.join(' ')}<${stamp(t)}>` : line}`;
    t += rest;
    return out;
  });
  return Model.rows(Model.parse(text.join('\n')).lines);
}
const LINES = [
  ['hoje a rua é nossa', 0.36, 0.5], ['pode chamar todo mundo', 0.4, 0.6], ['que a noite começou agora', 0.33, 0.5], ['ninguém vai dormir cedo', 0.38, 0.7],
  ['acende a luz do quintal e aumenta esse som', 0.3, 0.7], ['vem', 0.6, 0.4], ['vem comigo', 0.5, 1], ['o vento bate na janela', 0.5, 0.6], ['e a cidade inteira escuta', 0.45, 0.6],
];
const COMMON = [...LINES, ...LINES.map(([line, step, rest]) => [line.split(' ').reverse().join(' '), step, rest])];
const FAST = [['acorda cedo corre pega o trem das seis e meia', 0.2, 0.2], ['troca o passo troca a rua troca tudo que incomoda', 0.2, 0.2], ['fala baixo pensa alto junta a turma e vem pra roda', 0.19, 0.2], ['ninguém para', 0.25, 0.3], ['bate palma bate o pé que o chão balança', 0.22, 0.3]];
const SLOW = [['quando a chuva parar', 1, 1.2], ['eu volto', 1.4, 1.2], ['extraordinariamente devagar', 1.2, 1.2], ['a janela ainda guarda o cheiro do café', 0.8, 1]];
const film = (list, options = {}) => Mural.create({ list, width: 1920, height: 1080, measure, ...options });

test('toda palavra da letra vira uma palavra da animação, na ordem', () => {
  for (const words of [true, false]) {
    const scenes = Mural.cast(song(COMMON, { words }));
    const said = scenes.flatMap((scene) => (scene.path === Mural.BLOCK ? scene.lines.flat() : scene.lines[0].flatMap((unit) => unit.words)));
    assert.equal(said.map((word) => word.text).join(' '), COMMON.map(([line]) => line).join(' '));
    said.reduce((before, word) => { assert.ok(word.s > before, `${word.text} em ${word.s}`); return word.s; }, 0);
  }
});

const wordsOf = (scenes) => scenes.flatMap((scene) => (scene.path === Mural.BLOCK ? scene.lines.flat() : scene.lines[0].flatMap((unit) => unit.words)));
const heard = (lrc, options) => wordsOf(Mural.cast(Model.rows(Model.parse(lrc).lines), options));
test('sem marcas, a animação não fica para trás de quem canta rápido e faz pausa', () => {
  // A voz real: 0,18 s por sílaba, e dois segundos de pausa depois de cada verso.
  const verses = ['corre que a rua vai fechar', 'pega o casaco e vem dançar', 'tem uma luz no fim do mar', 'ninguém aqui quer descansar', 'abre a janela devagar'];
  const truth = [], lines = [];
  let t = 2;
  for (const verse of verses) {
    lines.push(`[${stamp(t)}]${verse}`);
    for (const word of verse.split(' ')) { truth.push(t); t += 0.18 * (word.match(/[aeiouáéíóúâêôãõ]+/g) || ['']).length; }
    t += 2;
  }
  const said = heard(lines.join('\n'));
  const late = said.map((word, i) => word.s - truth[i]);
  assert.ok(Math.max(...late) < 0.9, late.map((x) => x.toFixed(2)).join(' '));
});

test('um verso que passa do começo do próximo não empurra o próximo', () => {
  const said = heard('[00:01.00]<00:01.00>um <00:02.00>verso <00:04.20>muito <00:04.60>comprido\n[00:04.00]<00:04.00>outro <00:04.50>já <00:05.00>começou');
  assert.deepEqual(said.slice(4).map((word) => word.s), [4, 4.5, 5]);
  assert.deepEqual(said.slice(0, 2).map((word) => word.s), [1, 2]);
  said.reduce((before, word) => { assert.ok(word.s > before); return word.s; }, 0);
});

test('numa segunda voz, as palavras que faltam se repartem, sem se amontoar', () => {
  const said = heard('[00:10.00]<00:10.00>um <00:11.00>dois <00:14.00>três <00:15.00>quatro <00:16.00>cinco\n[00:12.00]<00:12.00>outra <00:13.00>voz');
  assert.deepEqual(said.map((word) => word.s), [10, 11, 11.25, 11.5, 11.75, 12, 13]);
});

test('sem marcas, a palavra comprida dura mais também em russo e em árabe', () => {
  const steps = (lrc) => heard(lrc).map((word, i, all) => (all[i + 1]?.s ?? NaN) - word.s);
  for (const line of ['я тебя никогда не забуду', 'يا حبيبي السلام في البيت']) {
    const wait = steps(`[00:10.00]${line}\n[00:16.00]${line}`);
    assert.ok(wait[2] > wait[0] * 1.5, wait.slice(0, 4).join());
  }
});

test('no fim do trecho do vídeo, a última palavra continua no quadro', () => {
  const list = song([...COMMON, ...COMMON]), rows = list.filter((row) => !row.gap), [width, height] = [1080, 1180];
  for (const path of [...Mural.OTHERS, Mural.BLOCK]) for (const n of [4, 9, 13]) {
    const made = film(list, { width, height, only: [path] });
    made.limit(rows[n - 3].t, rows[n + 1].t - 0.001);
    const seen = made.quads(rows[n + 1].t + 0.5).filter((l) => l.alpha > 0.5 && l.x > 0 && l.x < width && l.y > 0 && l.y < height);
    assert.ok(seen.length > 1, `${path} no verso ${n}`);
  }
});

test('marcas todas no mesmo instante valem como letra sem marcas', () => {
  const said = heard('[00:01.00]<00:01.00>quatro <00:01.00>palavras <00:01.01>de <00:01.01>teste\n[00:06.00]fim');
  assert.ok(said[3].s - said[0].s > 0.6, said.map((word) => word.s).join());
});

test('os movimentos não se repetem perto um do outro, e todos aparecem', () => {
  const all = new Set(), first = new Set();
  for (let n = 0; n < 24; n++) {
    const paths = Mural.cast(song([[`verso número ${'abcdefghijklmnopqrstuvwx'[n]}`, 0.5, 1], ...COMMON, ...COMMON, ...COMMON, ...COMMON])).map(({ path }) => path);
    first.add(paths[0]);
    paths.forEach((path, i) => {
      all.add(path);
      const last = paths.lastIndexOf(path, i - 1);
      if (i && last >= 0) assert.ok(i - last > (path === Mural.BLOCK ? 2 : 10), `${path} em ${last} e ${i}`);
    });
  }
  assert.equal(all.size, 22);
  // Músicas diferentes não abrem todas do mesmo jeito.
  assert.ok(first.size > 6, [...first].join());
});

test('a mesma música sai sempre igual', () => {
  const [a, b] = [0, 1].map(() => film(song(COMMON)).film.map((scene) => [scene.path, scene.names.join()].join()));
  assert.deepEqual(a, b);
});

test('uma entrada só volta depois de outras seis, e as dezoito existem', () => {
  assert.equal(Mural.NAMES.length, 18);
  const made = film(song([['vem', 0.6, 2.5], ['vem', 0.6, 2.5], ['agora', 0.6, 2.5], ...COMMON, ...COMMON]));
  const names = made.film.flatMap((scene) => made.lay(scene).words.map((word) => word.name));
  names.forEach((name, i) => assert.ok(!names.slice(Math.max(0, i - 6), i).includes(name), `${name} na palavra ${i}`));
  assert.equal(new Set(names).size, 18);
});

const FRAMES = { deitado: [1920, 1080], 'em pé': [1080, 1180], celular: [375, 812], baixo: [844, 390] };
// As palavras que não estão inteiras e claras enquanto são cantadas.
function hidden(made, rate, [width, height]) {
  const all = made.film.flatMap((scene, id) => made.lay(scene).words.map((word, i) => ({ id, i, word, next: scene.words[i + 1]?.t ?? word.end + 0.3 })));
  const bad = all.filter(({ id, i, word, next }) => {
    const t = word.t + Math.min(0.25, (next - word.t) * 0.8);
    const own = made.quads(t * rate).filter((l) => l.id === id && l.w === i);
    const out = Math.max(...own.flatMap((l) => l.q.map(([x, y]) => Math.max(-x, x - width, -y, y - height))));
    return own.length !== word.form.letters.length || out > 0.02 * width || Math.min(...own.map((l) => l.alpha)) < 0.35;
  });
  return { all, bad };
}
for (const [frame, size] of Object.entries(FRAMES)) test(`quadro ${frame}: cada palavra está inteira e legível quando é cantada`, () => {
  const [width, height] = size, songs = [['comum', song(COMMON), 1], ['sem marcas', song(COMMON, { words: false }), 1], ['rápida', song(FAST), 1], ['lenta', song(SLOW), 1], ['acelerada', song(COMMON), 1.35], ['desacelerada', song(COMMON), 0.7]];
  // Cada movimento passa sozinho pelas mesmas músicas.
  for (const path of [null, ...Mural.OTHERS]) for (const [name, list, rate] of songs) {
    const made = film(list, { width, height, rate, only: path && [path] }), { all, bad } = hidden(made, rate, size);
    assert.ok(bad.length <= all.length * (path ? 0.08 : 0.03), `${path} ${name}: ${bad.map(({ word, id }) => `${word.text} (${made.film[id].path})`).join(', ')}`);
  }
});

test('toda palavra cantada aparece inteira no quadro em algum instante, em qualquer movimento', () => {
  const [width, height] = FRAMES.deitado;
  for (const path of [...Mural.OTHERS, Mural.BLOCK]) {
    const cut = [];
    let count = 0;
    for (const step of [0.6, 0.45, 0.3]) for (const first of ['um verso', 'outra rua', 'ela vem só']) {
      const made = film(song([[first, step, 0.5], ...LINES.map(([line, , rest]) => [line, step, rest])]), { only: [path] });
      made.film.forEach((scene, id) => made.lay(scene).words.forEach((word, i) => {
        const until = Math.max(word.t + 0.15, Math.min((scene.words[i + 1]?.t ?? word.end + 0.3) + 0.1, word.t + 0.6));
        let out = Infinity;
        for (let t = word.t + 0.05; t <= until && out > 5; t += 0.05) {
          const own = made.quads(t).filter((l) => l.id === id && l.w === i);
          if (own.length) out = Math.min(out, Math.max(...own.flatMap((l) => l.q.map(([x, y]) => Math.max(-x, x - width, -y, y - height)))));
        }
        count++;
        if (out > 30) cut.push(`${word.text} ${Math.round(out)}`);
      }));
    }
    assert.ok(cut.length <= count * 0.002, `${path}: ${cut.join(', ')}`);
  }
});

test('no carrossel, no tambor e no cubo, a palavra que virou de lado some antes de virar um risco', () => {
  for (const path of ['carrossel', 'tambor', 'cubo']) for (const [line] of LINES) {
    const made = film(song([[line, 0.5, 0.5]]), { only: [path] }), [scene] = made.film;
    made.lay(scene);
    for (let t = scene.flat[0].s; t < scene.flat.at(-1).e; t += 0.05) for (const l of made.letters(t)) {
      if (!scene.words[l.w] || t < scene.words[l.w].s + 0.6) continue;
      const flat = Math.abs(l.p.a * l.p.d - l.p.b * l.p.c) / (l.p.scale * l.p.scale);
      if (flat < 0.25) assert.ok(l.alpha < 0.25, `${path} em ${t.toFixed(2)}: ${l.char} com ${l.alpha.toFixed(2)}, achatada a ${flat.toFixed(2)}`);
    }
  }
});

test('nenhuma letra salta de um quadro para o outro', () => {
  const tall = { width: 1080, height: 1920 };
  for (const [rate, list, path, size] of [[1, song(COMMON)], [1, song(FAST)], [0.8, song(SLOW)], ...Mural.OTHERS.flatMap((one) => [[1, song(LINES), one], [1, song(FAST), one], [1, song(FAST), one, tall]])]) {
    const made = film(list, { rate, only: path && [path], ...size });
    let before = new Map();
    for (let t = 0; t < (path ? 20 : 45); t += 1 / 60) {
      const now = new Map();
      for (const l of made.quads(t * rate, t)) {
        const key = `${l.id} ${l.w} ${l.i}`, was = before.get(key);
        if (was) {
          l.v = [l.x - was.x, l.y - was.y];
          assert.ok(Math.abs(l.alpha - was.alpha) < 0.16, `${made.film[l.id].path}: luz em ${t}`);
          if (was.v && l.alpha > 0.15) assert.ok(Math.hypot(l.v[0] - was.v[0], l.v[1] - was.v[1]) < 10, `${made.film[l.id].path} em ${t}`);
        } else assert.ok(l.alpha < 0.12, `nasceu de uma vez em ${t}`);
        now.set(key, l);
      }
      before = now;
    }
  }
});

test('no canto rápido, nenhum movimento arranca de uma vez', () => {
  const quick = (step) => song([['tarde vem, tarde vem, leva meu som daqui bem', step, 0.3], ['rua sem fim, rua sem fim, diz pra onde vai sol', step, 0.3], ['canta pra mim, canta pra mim outra vez agora', step, 0.3]]);
  for (const path of Mural.OTHERS) for (const step of [0.16, 0.24, 0.35]) {
    const made = film(quick(step), { only: [path] }), pulls = [];
    let before = new Map();
    for (let t = 0; t < 12; t += 1 / 60) {
      const now = new Map();
      for (const l of made.quads(t)) {
        const key = `${l.id} ${l.w}`, word = now.get(key) || { x: 0, y: 0, alpha: 0, n: 0 };
        now.set(key, { x: word.x + l.x, y: word.y + l.y, alpha: word.alpha + l.alpha, n: word.n + 1 });
      }
      let most = 0;
      for (const [key, word] of now) {
        for (const part of ['x', 'y', 'alpha']) word[part] /= word.n;
        const was = before.get(key);
        if (!was || was.n !== word.n) continue;
        word.v = [word.x - was.x, word.y - was.y];
        if (was.v && word.x > 0 && word.x < 1920 && word.y > 0 && word.y < 1080) most = Math.max(most, Math.hypot(word.v[0] - was.v[0], word.v[1] - was.v[1]) * Math.min(1, word.alpha * 2));
      }
      pulls.push(most);
      before = now;
    }
    // Em alturas da tela por segundo ao quadrado, sem contar os 5% de quadros mais bruscos.
    const pull = pulls.sort((a, b) => a - b)[Math.floor(pulls.length * 0.95)] * 3600 / 1080;
    assert.ok(pull < 7.4, `${path} a ${step} s por palavra: ${pull.toFixed(1)}`);
  }
});

test('na voz rápida, a cena que entra não nasce em cima da que sai', () => {
  const lines = ['corre que a rua vai fechar agora', 'pega o casaco e vem dançar comigo', 'tem uma luz no fim do mar', 'ninguém aqui quer descansar hoje', 'abre a janela bem devagar', 'que o sol já vem de lá'];
  for (const size of [FRAMES.deitado, FRAMES['em pé']]) {
    let swaps = 0;
    const covered = [];
    for (const [step, rest] of [[0.18, 0.02], [0.24, 0.1], [0.32, 0.25]]) for (let first = 0; first < 6; first++) {
      const turned = [...lines.slice(first), ...lines.slice(0, first)];
      const made = film(song([...turned, ...turned].map((line) => [line, step, rest])), { width: size[0], height: size[1] }), long = new Map();
      for (let t = 0.8; t < made.film.at(-1).flat.at(-1).e; t += 1 / 30) {
        const words = new Map();
        for (const l of made.quads(t)) {
          const key = `${l.id} ${l.w}`, box = words.get(key) || { id: l.id, alpha: 0, n: 0, xs: [], ys: [] };
          box.alpha += l.alpha;
          box.n++;
          for (const [x, y] of l.q) { box.xs.push(x); box.ys.push(y); }
          words.set(key, box);
        }
        const lit = [...words.values()].filter((box) => box.alpha / box.n > 0.3).map((box) => ({ id: box.id, left: Math.min(...box.xs), right: Math.max(...box.xs), top: Math.min(...box.ys), low: Math.max(...box.ys) }));
        const over = lit.find((a) => lit.some((b) => b.id < a.id && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 8
          && Math.min(a.low, b.low) - Math.max(a.top, b.top) > 0.25 * Math.min(a.low - a.top, b.low - b.top)));
        if (over) long.set(over.id, (long.get(over.id) || 0) + 1);
      }
      swaps += made.film.length - 1;
      for (const [id, frames] of long) if (frames > 2) covered.push(`${made.film[id - 1].path} > ${made.film[id].path}`);
    }
    assert.ok(covered.length < swaps * 0.1, `${size.join('x')}: ${covered.length} de ${swaps}: ${covered.join(', ')}`);
  }
});

test('ponteiro, órbita e sanfona: o que já foi cantado fica mais fraco que a palavra da vez', () => {
  for (const path of ['ponteiro', 'orbita', 'sanfona']) for (const size of [{}, { width: 1080, height: 1920 }]) {
    const made = film(song([['hoje a rua é nossa', 0.6, 0.5]]), { only: [path], ...size }), [scene] = made.film;
    made.lay(scene);
    const last = scene.words.at(-1), all = made.letters(last.s + 0.55), of = (w) => all.filter((l) => l.w === w).map((l) => l.alpha);
    assert.ok(Math.min(...of(scene.words.length - 1)) > 0.95, path);
    for (const key of scene.keys.slice(0, -1)) {
      const w = scene.words.findIndex((word) => word.s === key.s), old = of(w);
      if (old.length) assert.ok(Math.max(...old) < 0.72, `${path}: ${scene.words[w].text} com ${Math.max(...old)}`);
    }
  }
});

test('mudar a velocidade aos poucos não move as letras de lugar', () => {
  const made = film(song(COMMON));
  let before = null;
  for (let i = 0; i <= 60; i++) {
    const rate = 1 - i * 0.002, time = 9 + i / 60 * rate;
    made.tune(rate);
    const now = new Map(made.quads(time, i / 60).map((l) => [`${l.id} ${l.w} ${l.i}`, l]));
    if (before) for (const [key, l] of now) if (before.has(key) && l.alpha > 0.2) assert.ok(Math.hypot(l.x - before.get(key).x, l.y - before.get(key).y) < 45, key);
    before = now;
  }
  assert.ok(made.fits(1.1) && !made.fits(1.6));
});

test('o trecho do vídeo mostra as mesmas cenas da letra inteira', () => {
  const list = song(COMMON), whole = film(list), cut = film(list), rows = list.filter((row) => !row.gap);
  const [from, until] = [rows[4].t, rows[8].t - 0.001];
  cut.limit(from, until);
  const said = (made, t) => made.quads(t).filter((l) => l.alpha > 0.3).map((l) => made.film[l.id].words[l.w]);
  let seen = 0;
  for (let t = from + 0.6; t < rows[7].t; t += 0.1) {
    const [a, b] = [said(whole, t), said(cut, t)].map((words) => words.filter((word) => word.s >= from && word.s <= until).map((word) => word.text).join());
    assert.equal(b, a, `em ${t}`);
    seen += b.length;
  }
  assert.ok(seen > 0);
  for (let t = from; t < until + 6; t += 0.1) for (const word of said(cut, t)) assert.ok(word.s <= until, word.text);
  assert.ok(said(cut, until + 5).length > 0, 'a última cena do trecho fica até o fim');
});

test('antes de um trecho sem voz a cena sai; no fim da música, a última fica', () => {
  const list = song([['a casa dorme', 0.5, 9], ['e o dia chega', 0.5, 1]]);
  const gap = list.find((row) => row.gap), made = film(list);
  assert.ok(gap);
  assert.equal(made.film.length, 2);
  assert.equal(made.quads(gap.t + 0.6).length, 0);
  assert.ok(made.quads(list.at(-1).t + 60).length > 0);
});

test('japonês se divide em palavras, árabe corre da direita para a esquerda', () => {
  const [scene] = Mural.cast(Model.rows(Model.parse('[00:01.00]夜の街を歩いて行く。\n[00:06.00]夢').lines));
  const text = (scene.path === Mural.BLOCK ? scene.lines.flat() : scene.lines[0].flatMap((unit) => unit.words)).map((word) => word.text);
  assert.ok(text.length > 3, text.join('|'));
  assert.ok(text.join('').startsWith('夜の街を歩いて行く。'));
  for (let i = 0; i < 9; i++) {
    const made = film(Model.rows(Model.parse(`[00:01.00]البيت ${'ا'.repeat(i + 1)} الكبير`).lines)), { path } = made.film[0];
    if (!['fita', 'onda', 'roda', Mural.BLOCK].includes(path)) continue;
    const { words } = made.lay(made.film[0]);
    assert.ok(words[0].x + (words[0].ox || 0) > words.at(-1).x + (words.at(-1).ox || 0), path);
  }
});

test('sílabas marcadas formam uma palavra só, e a tradução fica de fora', () => {
  const list = Model.rows(Model.parse('[00:01.00]<00:01.00>can<00:01.40>ta <00:02.00>mais<00:02.50>\n[00:01.00]sing more\n[00:05.00]fim').lines);
  const [scene] = Mural.cast(list), words = scene.path === Mural.BLOCK ? scene.lines.flat() : scene.lines[0].flatMap((unit) => unit.words);
  assert.deepEqual(words.slice(0, 2).map((word) => [word.text, word.s]), [['canta', 1], ['mais', 2]]);
  assert.ok(!words.some((word) => word.text === 'sing'));
});

test('letra vazia, símbolos soltos e marcas no mesmo instante não quebram a conta', () => {
  assert.equal(film([]).quads(3).length, 0);
  const made = film(Model.rows(Model.parse('[00:01.00]♪\n[00:01.10]<00:01.10>um <00:01.10>dois <00:01.10>três\n[00:02.00]...').lines));
  for (let t = 0; t < 6; t += 0.05) for (const l of made.quads(t)) assert.ok(Number.isFinite(l.x + l.y + l.tall + l.alpha));
});

/* Quadros de 60 Hz em que uma parte atrasa. late é a parte, de 0 a 1, e pode depender da nitidez. */
const play = (view, seconds, late) => {
  let debt = 0;
  for (let t = 0; t < seconds;) {
    debt += typeof late === 'function' ? late(view.value) : late;
    const dt = debt >= 1 ? 1 / 30 : 1 / 60;
    if (debt >= 1) debt--;
    view.see(dt);
    t += dt;
  }
  return view.value;
};
test('nitidez: alguns quadros atrasados não borram a letra', () => {
  const view = Mural.sharpness();
  assert.equal(play(view, 60, 0.1), 1);
  view.see(0.24);
  view.see(0.2);
  assert.equal(play(view, 5, 0), 1, 'uma engasgada');
});
test('nitidez: num computador lento ela baixa pouco, e volta quando dá', () => {
  const view = Mural.sharpness();
  const low = play(view, 10, (sharp) => (sharp < 0.8 ? 0.1 : 0.8));
  assert.ok(low < 1 && low >= 0.75, String(low));
  assert.equal(play(view, 40, 0), 1);
});
test('nitidez: se baixar não adianta, a letra fica nítida', () => {
  const view = Mural.sharpness();
  for (let i = 0; i < 1200; i++) view.see(1 / 30);
  assert.equal(view.value, 1);
});
test('nitidez: num computador muito lento, baixar ainda conta', () => {
  for (const [least, more] of [[0.01, 0.08], [0.02, 0.1], [0.03, 0.17]]) {
    const view = Mural.sharpness();
    for (let t = 0; t < 60;) { const dt = least + more * view.value ** 2; view.see(dt); t += dt; }
    assert.equal(view.value, 0.75, `${least} ${more}`);
  }
});
test('nitidez: a cena que fica mais pesada não passa por falta de efeito', () => {
  const view = Mural.sharpness();
  for (let t = 0; t < 60;) { const dt = 0.008 + (0.016 + 0.012 * Math.min(1, t / 6)) * view.value ** 2; view.see(dt); t += dt; }
  assert.equal(view.value, 0.75);
});
test('nitidez: não fica indo e voltando quando a nitidez cheia pesa', () => {
  const view = Mural.sharpness();
  let changes = 0, before = 1;
  for (let i = 0; i < 60 * 120; i++) { view.see(view.value === 1 ? 1 / 40 : 1 / 60); if (view.value !== before) { changes++; before = view.value; } }
  assert.ok(changes <= 12, String(changes));
});

const LONG = [['uma frase comprida demais para caber numa cena só porque ela continua andando pela rua até o fim da madrugada inteira', 0.4, 0.5]];
const ENDS = { comum: COMMON, curta: [...LINES, ['vem', 0.5, 0.5]], comprida: [...LINES, ...LONG], direita: [...LINES, ['يا حبيبي السلام في البيت', 0.5, 0.5]], japonês: [...LINES, ['夜明けまで歩いて行こう', 0.5, 0.5]] };
const SIZES = [[1920, 1080], [1366, 600], [420, 820], [1080, 1920]];
const boxOf = (l) => [[0, 1], [2, 1], [2, 3], [0, 3]].map(([a, b]) => { const u = (l.box[a] + l.lean * l.box[b]) * l.grown, v = l.box[b] * l.grown; return [l.x + l.p.a * u + l.p.c * v, l.y + l.p.b * u + l.p.d * v]; });
test('desfecho: a última frase aparece inteira, em pé e na ordem, em qualquer movimento e tela', () => {
  for (const [name, verses] of Object.entries(ENDS)) for (const [width, height] of SIZES) for (const path of name === 'comum' ? [...Mural.OTHERS, Mural.BLOCK] : ['voo', 'roda', Mural.BLOCK]) {
    const list = song(verses), end = list.at(-1).words.at(-1).end + 2, made = film(list, { width, height, only: [path] });
    for (const sway of [end, end + 3, end + 7]) {
      const all = made.letters(end, sway, { age: 8, force: 1 }), at = `${name} ${path} ${width}x${height}`;
      assert.equal(all.length, Model.linePieces(verses.at(-1)[0]).groups.flat().filter((char) => char !== ' ').length, at);
      const rtl = name === 'direita';
      all.forEach((l, i) => {
        assert.ok(l.alpha >= 0.83 && Math.abs(Math.atan2(l.p.b, l.p.a)) < 0.06 && l.haze < 0.01, at);
        for (const [x, y] of boxOf(l)) assert.ok(x > 0.03 * width && x < 0.97 * width && y > 0.08 * height && y < 0.92 * height, `${at} ${x} ${y}`);
        const next = all[i + 1];
        if (next) assert.ok(next.y > l.y + 0.5 * 100 * l.grown || (rtl ? next.x < l.x + 1 : next.x > l.x), `${at}: ordem`);
      });
    }
  }
});
test('desfecho: as letras se reorganizam sem salto, e desfazem sem salto se a música volta', () => {
  for (const name of ['comum', 'comprida']) for (const path of [...Mural.OTHERS, Mural.BLOCK]) {
    const list = song(ENDS[name]), made = film(list, { only: [path] }), end = list.at(-1).words.at(-1).end + 0.2;
    const id = (l) => `${l.w} ${l.i} ${l.char}`;
    let before = null, speed = new Map();
    const step = (sway, finale) => {
      const now = new Map(made.letters(end, sway, finale).map((l) => [id(l), l]));
      if (before) for (const [key, l] of now) {
        const was = before.get(key);
        if (!was) { assert.ok(l.alpha < 0.05, `${path} ${key} surge com ${l.alpha}`); continue; }
        if (Math.max(l.alpha, was.alpha) < 0.02) continue;
        assert.ok(Math.abs(l.alpha - was.alpha) < (finale?.force < 1 ? 0.13 : 0.09), `${path} ${key} alfa ${was.alpha} ${l.alpha}`);
        const [dx, dy] = [l.x - was.x, l.y - was.y], old = speed.get(key), out = l.x < -60 || l.x > 1980 || l.y < -60 || l.y > 1140;
        // Nenhum tranco: a velocidade muda aos poucos de um quadro para o outro.
        if (old && !out) assert.ok(Math.hypot(dx - old[0], dy - old[1]) < (finale?.force === 1 ? 1 : 12), `${path} ${key} tranco ${Math.hypot(dx - old[0], dy - old[1])}`);
        const turn = Math.abs(Math.atan2(l.p.b, l.p.a) - Math.atan2(was.p.b, was.p.a));
        assert.ok(Math.min(turn, 2 * Math.PI - turn) < (finale?.force < 1 ? 0.3 : 0.12), `${path} ${key} giro ${turn}`);
        speed.set(key, [dx, dy]);
      }
      if (before) for (const [key, l] of before) if (!now.has(key)) assert.ok(l.alpha < 0.05, `${path} ${key} some com ${l.alpha}`);
      before = now;
    };
    let t = 0;
    step(end, null);
    for (t = 1 / 60; t < 9; t += 1 / 60) step(end + t, { age: t, force: 1 });
    speed = new Map();
    for (let f = 1; f > 0; f -= 1 / 42) { t += 1 / 60; step(end + t, { age: t, force: f }); }
    step(end + t + 1 / 60, null);
  }
});
test('desfecho: espera a última palavra chegar, mesmo com a música no fim', () => {
  const list = song(COMMON), made = film(list), last = made.film.at(-1).flat.at(-1);
  assert.equal(made.ending(last.e + 2, last.e + 9), last.e + 2);
  assert.ok(made.ending(last.s - 1, last.e + 9) >= last.e);
  assert.ok(made.ending(last.s - 3, last.e + 1) > last.s + 0.6);
  assert.ok(made.ending(last.s - 3, last.s + 0.2) < last.s + 0.2, 'começa antes de o tempo parar');
});
test('desfecho: com a música acabando junto com a voz, nada salta nem perde a medida', () => {
  for (const words of [true, false]) for (const path of [...Mural.OTHERS, Mural.BLOCK]) for (const rest of [0.1, 0.5, 1, 1.5, 2.5]) {
    const list = song([...LINES, ['e a cidade inteira escuta esse som', 0.4, 0.5]], { words }), made = film(list, { only: [path] }), last = made.film.at(-1).flat.at(-1);
    const end = last.e + rest, from = made.ending(Model.finaleAt(list, end), end), old = new Map();
    for (let n = 0; n < 200; n++) {
      const t = from + n / 60, all = made.letters(Math.min(t, end), t, { age: n / 60, force: 1 });
      const now = new Map(all.map((l) => [`${l.w} ${l.i}`, l]));
      for (const [key, l] of now) {
        assert.ok([l.x, l.y, l.alpha, l.grown, l.p.a, l.p.b, l.p.c, l.p.d].every(Number.isFinite), `${path} ${rest} ${key} sem medida`);
        const was = old.get(key), at = [l.x, l.y], step = was && [at[0] - was.at[0], at[1] - was.at[1]];
        if (was?.step && l.alpha > 0.15 && l.x > 0 && l.x < 1920 && l.y > 0 && l.y < 1080) assert.ok(Math.hypot(step[0] - was.step[0], step[1] - was.step[1]) < 12, `${path} ${rest} ${key} salta em ${(n / 60).toFixed(2)}: ${Math.hypot(step[0] - was.step[0], step[1] - was.step[1])}`);
        old.set(key, { at, step });
      }
      for (const key of old.keys()) if (!now.has(key)) old.delete(key);
    }
  }
});
test('desfecho: o que estava fora da tela não surge nela de uma vez', () => {
  const slice = (l, W, H) => {
    const box = boxOf(l), [xs, ys] = [box.map((o) => o[0]), box.map((o) => o[1])];
    return Math.min(Math.max(...xs), W) - Math.max(Math.min(...xs), 0) > 0 && Math.min(Math.max(...ys), H) - Math.max(Math.min(...ys), 0) > 0;
  };
  for (const verse of ['vem ver a lua comigo', 'e a cidade inteira escuta esse som', 'é o fim', 'só eu e você à luz']) for (const [width, height] of [[1920, 1080], [1080, 1180]]) for (const path of [...Mural.OTHERS, Mural.BLOCK]) {
    const list = song([...LINES, [verse, 0.4, 0.5]]), made = film(list, { width, height, only: [path] }), end = list.at(-1).words.at(-1).end + 1;
    const plain = new Map(made.letters(end, end).map((l) => [`${l.w} ${l.i}`, l]));
    for (const l of made.letters(end, end, { age: 0, force: 1 })) if (l.alpha > 0.1 && slice(l, width, height)) {
      const was = plain.get(`${l.w} ${l.i}`);
      assert.ok(was && slice(was, width, height), `${path} ${verse} ${width}: ${l.char} em ${l.x}, ${l.y}`);
    }
  }
});
test('desfecho: mudar o corte do vídeo não muda o final', () => {
  const list = song([...LINES, ['vem comigo', 0.5, 0.5], ['a rua toda canta', 0.4, 0.5]]), end = list.at(-1).words.at(-1).end + 1;
  const used = film(list), fresh = film(list);
  used.limit(list[0].t, list.at(-1).t - 0.001);
  used.letters(list.at(-1).t - 0.1);
  for (const made of [used, fresh]) made.limit(list[0].t, Infinity);
  const see = (made) => made.letters(end, 5, { age: 2, force: 1, room: 9 });
  assert.deepEqual(see(used), see(fresh));
});
test('desfecho: com pouco tempo até o fim, a frase chega antes', () => {
  const list = song(COMMON), made = film(list), end = list.at(-1).words.at(-1).end;
  const late = made.letters(end, end, { age: 2.4, force: 1, room: 3 }), slow = made.letters(end, end, { age: 9, force: 1 });
  late.forEach((l, i) => assert.ok(Math.abs(l.x - slow[i].x) < 2 && Math.abs(l.y - slow[i].y) < 15));
});
const EACH = Object.entries(Mural.ENDS).flatMap(([part, names]) => names.map((name) => [part, name]));
test('desfecho: as variações cobrem todas as escolhas, e a mesma letra repete a dela', () => {
  const got = new Set(), whole = new Set();
  for (let n = 0; n < 400; n++) {
    const list = song([[`verso inventado ${n}`, 0.4, 0.5], ['outra frase aqui', 0.4, 0.5]]), one = film(list).end;
    assert.deepEqual(film(list, { width: 1080, height: 1180 }).end, one);
    for (const part of Object.keys(Mural.ENDS)) got.add(`${part} ${one[part]}`);
    whole.add(JSON.stringify(one));
  }
  assert.equal(got.size, EACH.length);
  assert.ok(whole.size > 250, String(whole.size));
});
test('desfecho: em toda variação a frase termina inteira, na ordem e sem letras encavaladas', () => {
  for (const [part, name] of EACH) for (const verses of Object.values(ENDS)) for (const [width, height] of SIZES) {
    const list = song(verses), end = list.at(-1).words.at(-1).end + 2, made = film(list, { width, height, ends: { [part]: name } }), at = `${part} ${name} ${width}x${height} ${verses.at(-1)[0]}`;
    const all = made.letters(end, end, { age: 9, force: 1 }), rtl = /[\u0600-\u06ff]/.test(verses.at(-1)[0]);
    all.forEach((l, i) => {
      for (const [x, y] of boxOf(l)) assert.ok(x > 0.03 * width && x < 0.97 * width && y > 0.08 * height && y < 0.92 * height, `${at} ${x} ${y}`);
      assert.ok(l.alpha >= 0.83 && l.glow >= 0 && l.glow <= 1 && Math.abs(Math.atan2(l.p.b, l.p.a)) < 0.06, at);
      const next = all[i + 1], lines = next && next.y > l.y + 40 * l.grown;
      if (next && !lines) assert.ok(rtl ? next.x < l.x : next.x > l.x, `${at} ordem`);
      if (lines) assert.ok(next.y - l.y > 50 * Math.min(l.grown, next.grown), `${at} linhas`);
    });
  }
});
test('desfecho: em toda chegada a frase está completa quando a luz começa', () => {
  for (const arrive of Mural.ENDS.arrive) for (const path of [...Mural.OTHERS, Mural.BLOCK]) {
    const list = song(ENDS.comprida), made = film(list, { only: [path], ends: { arrive } }), end = list.at(-1).words.at(-1).end + 1;
    const [now, after] = [3.8, 3.9].map((age) => made.letters(end, end, { age, force: 1 }));
    assert.equal(now.length, after.length, `${arrive} ${path}`);
    now.forEach((l, i) => assert.ok(l.alpha > 0.93 && Math.hypot(l.x - after[i].x, l.y - after[i].y) < 4, `${arrive} ${path} ${l.char} ${l.alpha}`));
  }
});
test('desfecho: em toda variação as letras chegam e a luz passa sem tranco', () => {
  // Só a chegada depende do movimento da câmera. As outras escolhas valem com a frase já pronta.
  const cases = EACH.flatMap(([part, name]) => (part === 'arrive' ? ['voo', 'roda', 'onda', Mural.BLOCK] : part === 'halo' ? [] : ['voo']).flatMap((path) => (name === 'redemoinho' ? [-1, 1] : [1]).map((way) => [part, name, path, way])));
  for (const [part, name, path, way] of cases) {
    const list = song(ENDS.comprida), made = film(list, { only: [path], ends: { [part]: name, way } }), end = list.at(-1).words.at(-1).end + 1, old = new Map();
    for (let n = 0; n < (part === 'light' ? 15 : 5) * 60; n++) for (const l of made.letters(end + n / 60, end + n / 60, { age: n / 60, force: 1 })) {
      const key = `${l.w} ${l.i}`, was = old.get(key), fresh = !was || was.n < n - 1, at = `${part} ${name} ${path} ${key} em ${(n / 60).toFixed(2)}`;
      const step = fresh ? null : [l.x - was.l.x, l.y - was.l.y];
      if (fresh && n) assert.ok(l.alpha < 0.05, `${at} surge`);
      if (!fresh && Math.max(l.alpha, was.l.alpha) > 0.02) {
        assert.ok(Math.abs(l.alpha - was.l.alpha) < 0.09 && Math.abs(l.glow - was.l.glow) < 0.06, `${at} luz`);
        if (was.step && l.x > 0 && l.x < 1920 && l.y > 0 && l.y < 1080) assert.ok(Math.hypot(step[0] - was.step[0], step[1] - was.step[1]) < 1.2, `${at} tranco ${Math.hypot(step[0] - was.step[0], step[1] - was.step[1])}`);
      }
      old.set(key, { l, n, step });
    }
  }
});
test('desfecho: a luz passa pela frase, e o resto da música não muda', () => {
  const list = song(COMMON), made = film(list), end = list.at(-1).words.at(-1).end + 1;
  const lit = made.letters(end, end, { age: 5, force: 1 });
  assert.ok(lit.some((l) => l.glow > 0.6) && lit.every((l) => l.glow > 0.1));
  assert.deepEqual(made.letters(end, end, { age: 2, force: 0 }), made.letters(end, end));
  assert.deepEqual(made.letters(3, 3, { age: 2, force: 1 }), made.letters(3, 3));
});
