/* ═════════════════════════════════════════════════════════
   VARISPEED — palavras em movimento
   Cada palavra entra do seu jeito quando é cantada, e cada trecho da letra tem um
   movimento próprio: a câmera anda pelas palavras, gira, mergulha ou se afasta.
   Sem DOM: cast() reparte a letra em cenas, create() faz as contas e desenha num canvas
   2D. A posição só depende do tempo da música e do relógio do balanço (sway), então a
   tela e o vídeo usam o mesmo código.
   ═════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./lyrics-model.js'));
  else root.LyricsMural = factory(root.LyricsModel);
})(typeof self !== 'undefined' ? self : this, (Model) => {
  'use strict';

  const TIGHT = -0.025;         // entre as letras, em tamanhos de letra
  const SPACE = 0.1;            // a mais no espaço entre palavras: viradas, elas parecem coladas
  const EARLY = 0.3;            // a palavra começa a vir antes da voz e chega junto com ela
  const COME = 1.05;
  const SHOW = 0.36;            // aparece aos poucos, letra por letra, saindo do borrão
  const EXIT = 0.85, OVERLAP = 0.26;
  const SWAP = 0.7;             // quando uma cena entra com a outra ainda na tela, as duas andam juntas
  const PAUSE = 1.5;            // um silêncio maior que este separa duas cenas
  const RAD = Math.PI / 180;
  const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const smooth = (x) => { const p = clamp(x, 0, 1); return p * p * p * (p * (p * 6 - 15) + 10); };
  // Uma mola sem balanço que parte e para devagar. arrive: 1 longe, 0 no lugar.
  const rest = (p) => { const x = 11 * p; return 1 - (1 + x + x * x / 2) * Math.exp(-x); };
  const arrive = (age) => (age <= 0 ? 1 : 1 - rest(clamp(age / COME, 0, 1)) / rest(1));
  const spin = (x, y, deg) => { const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD); return [x * c - y * s, x * s + y * c]; };
  function seeded(seed) {
    let a = (seed + 1) * 0x9E3779B9 | 0;
    return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }

  /* ── o tempo de cada palavra ──
     Usa as marcas da letra. Sem elas, estima pelas sílabas e pelo ritmo de canto. A
     tradução de baixo não tem tempo e fica de fora. s e e são segundos da música. */
  const segments = typeof Intl === 'object' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
  function tokens(text) {
    const out = [];
    for (const found of text.matchAll(/\S+/g)) {
      const word = found[0];
      if (!Model.linePieces(word).tight || !segments) { out.push({ from: found.index, to: found.index + word.length, gap: true }); continue; }
      // Japonês, chinês e tailandês não têm espaço: o navegador diz onde a palavra acaba.
      const first = out.length;
      for (const { index, segment, isWordLike } of segments.segment(word)) {
        if (!isWordLike && out.length > first) out[out.length - 1].to += segment.length;
        else out.push({ from: found.index + index, to: found.index + index + segment.length, gap: false });
      }
      out[out.length - 1].gap = true;
    }
    return out.map((token) => ({ ...token, text: text.slice(token.from, token.to) }));
  }
  /* Sem marcas, o verso dura o que a voz leva para cantar aquelas sílabas, e não o espaço
     inteiro até o próximo: depois dele costuma vir uma pausa. O ritmo sai dos versos em
     volta, porque a mesma música tem partes rápidas e lentas. Os números foram ajustados
     com letras que têm o tempo real de cada palavra. */
  const VOICE = { rest: 0.3, comma: 2, near: 2, fill: 0.8, ease: 0.8, fast: 0.08, slow: 0.3 };
  const SIGNS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu;
  const VOWELS = /[aeiouyаеиоуыэюяєαεηιουω]+/g; // latinas, cirílicas e gregas
  function syllables(word) {
    const plain = word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const heard = (plain.normalize('NFC').match(SIGNS) || []).length + (plain.match(VOWELS) || []).length;
    // Árabe, hebraico e outras escritas em que a vogal não aparece sozinha: umas duas letras por sílaba.
    return Math.max(1, heard || (/\p{Script=Latin}/u.test(plain) ? 1 : Math.round((plain.match(/\p{L}/gu) || []).length / 2)));
  }
  const weight = (word, last) => syllables(word.text) + VOICE.rest + (!last && /[,;:.!?…]["'”’)]*$/.test(word.text) ? VOICE.comma : 0);
  const middle = (list) => { const all = list.filter(Number.isFinite).sort((a, b) => a - b); return all[all.length >> 1] ?? VOICE.slow; };
  // Os versos com o tempo que cada um tem até o próximo, em segundos por sílaba.
  function measured(list) {
    const verses = list.map((row, i) => ({ row, next: list[i + 1] })).filter(({ row }) => !row.gap).map(({ row, next }) => {
      const text = row.text.split('\n')[0], all = tokens(text), found = (row.words || []).filter((word) => word.from < text.length);
      const marks = found.length && Model.paced(found) ? found : [];
      const load = all.reduce((sum, word, i) => sum + weight(word, i === all.length - 1), 0), room = Math.min(row.end, next?.t ?? Infinity) - row.t;
      // Um verso marcado mostra o ritmo de verdade aos vizinhos sem marca.
      const sung = marks.length > 2 ? (marks.at(-1).t - row.t) / (load - weight(all.at(-1), true)) / VOICE.ease : room / load;
      return { row, all, marks, load, room, each: sung };
    }).filter(({ all }) => all.length);
    verses.forEach((verse, i) => { verse.pace = clamp(middle(verses.slice(Math.max(0, i - VOICE.near), i + VOICE.near + 1).map(({ each }) => each)), VOICE.fast, VOICE.slow); });
    return verses;
  }
  function spoken({ row, all, marks, load, room, pace }) {
    if (!marks.length) {
      const each = Math.min(room * VOICE.fill / load, pace * VOICE.ease);
      let s = row.t;
      return all.map((word, i) => { const at = s; s += each * weight(word, i === all.length - 1); return { text: word.text, gap: word.gap, s: at, e: s, held: false }; });
    }
    const inside = (mark, at) => mark.t + (mark.end - mark.t) * clamp((at - mark.from) / (mark.to - mark.from || 1), 0, 1);
    return all.map(({ from, to, text: word, gap }) => {
      const mine = marks.filter((mark) => mark.from < to && mark.to > from);
      const near = mine[0] || marks.findLast((mark) => mark.to <= from) || marks[0], last = mine.at(-1) || near;
      return { text: word, gap, s: inside(near, from), e: inside(last, to), held: mine.length === 1 && Boolean(near.held) && near.from >= from && near.to <= to };
    });
  }
  /* Cada verso começa na hora dele. Se o anterior ainda não acabou, as palavras que faltam
     nele se repartem até lá: empurrar o próximo faria a letra correr para alcançar a voz. */
  const APART = 0.03;
  function settle(verses, rate) {
    verses.forEach((words, i) => {
      const next = verses[i + 1]?.[0].s ?? Infinity, late = words.findIndex((word) => word.s > next - APART * rate);
      if (late < 1) return;
      const from = words[late - 1].s, step = (next - from) / (words.length - late + 1);
      words.slice(late).forEach((word, n) => Object.assign(word, { s: from + step * (n + 1), e: from + step * (n + 2), held: false }));
    });
    let before = -Infinity;
    for (const word of verses.flat()) { word.s = Math.max(word.s, before + APART * rate); word.e = Math.max(word.e, word.s + 0.08); before = word.s; }
  }

  /* ── as cenas ──
     Cada cena tem um movimento. A ordem é sorteada, e o texto da letra é o sorteio: a mesma
     música sai sempre igual, e músicas diferentes saem diferentes. Um movimento só volta
     depois de vários outros, e dois parecidos não ficam lado a lado. */
  const BLOCK = 'bloco';
  const ALIKE = [['mergulho', 'corredor', 'afastar'], ['carrossel', 'tambor', 'cubo'], ['helice', 'orbita'], ['roda', 'espiral', 'pendulo', 'ponteiro'], ['torre', 'ladeira', 'sanfona', 'domino'], ['fita', 'onda', 'degraus'], ['voo', 'esquina']];
  const OTHERS = ALIKE.flat();
  const kin = (path) => ALIKE.findIndex((group) => group.includes(path));
  /* Sorteia sem repetir cedo: sai um dos que estão há mais tempo parados. rest é quantos
     dos últimos ficam de fora. */
  function shuffler(names, random, rest, clash = () => false) {
    const past = [];
    return () => {
      const free = names.filter((name) => !past.slice(0, rest).includes(name));
      const open = free.filter((name) => !past.length || !clash(name, past[0]));
      const pool = open.length ? open : free, pick = pool[Math.floor(random() * pool.length)];
      past.unshift(pick);
      return pick;
    };
  }
  function director(seed, only) {
    const random = seeded(seed), next = shuffler(only || OTHERS, random, only ? only.length - 1 : 10, (a, b) => kin(a) === kin(b));
    let wait = 1 + Math.floor(random() * 3);
    return () => {
      if (only || wait-- > 0) return next();
      wait = 2 + Math.floor(random() * 3);
      return BLOCK;
    };
  }
  const hash = (text) => { let h = 7; for (let i = 0; i < text.length; i++) h = h * 31 + text.charCodeAt(i) | 0; return h >>> 0; };
  const weights = new Map();
  function weigh(word) {
    if (!weights.has(word.text)) weights.set(word.text, word.text.length * (Model.linePieces(word.text).tight ? 2 : 1));
    return weights.get(word.text);
  }
  const span = (words) => words.reduce((n, word, i) => n + weigh(word) + (i && words[i - 1].gap ? 1 : 0), 0);
  // Na voz rápida, duas ou três palavras formam um grupo, para a câmera ter tempo. Cada uma ainda entra sozinha.
  function units(words, rate, most) {
    const out = [];
    let unit = [];
    words.forEach((word, i) => {
      unit.push(word);
      const next = words[i + 1];
      if (!next || ((next.s - unit[0].s) / rate >= 0.42 && span(unit) > 1) || span([...unit, next]) > most) { out.push(unit); unit = []; }
    });
    // Um grupo que durou pouco no fim do verso volta para o anterior.
    if (out.length > 1 && (out.at(-1).at(-1).e - out.at(-1)[0].s) / rate < 0.3 && span([...out.at(-2), ...out.at(-1)]) <= most + 3) out.at(-2).push(...out.pop());
    return out;
  }
  function rowsOf(words, most) {
    const each = span(words) / Math.max(1, Math.ceil(span(words) / most)), out = [];
    let row = [];
    for (const word of words) { if (row.length && span([...row, word]) > each + most / 5) { out.push(row); row = []; } row.push(word); }
    out.push(row);
    return out;
  }
  const joinWords = (words) => words.map((word, i) => word.text + (word.gap && i < words.length - 1 ? ' ' : '')).join('');
  // list vem de Model.rows. narrow é um quadro mais alto que largo: linhas curtas, e mais delas.
  // only limita os movimentos, para os testes.
  function cast(list, { rate = 1, narrow = false, only = null } = {}) {
    const verses = measured(list).map((verse) => {
      const words = spoken(verse), next = list[list.indexOf(verse.row) + 1];
      // Antes de um trecho sem voz, a cena sai para dar lugar aos três pontos.
      if (next?.gap) words.at(-1).stop = next.t;
      return words;
    });
    settle(verses, rate);
    for (const word of verses.at(-1) || []) word.last = true;
    const seed = hash(verses.map(joinWords).join('\n')), scenes = [], choose = director(seed, only);
    let left = verses;
    while (left.length) {
      const path = choose(), took = [];
      const [cut, most, few] = path === BLOCK ? [(words) => rowsOf(words, narrow ? 12 : 22), narrow ? 5 : 3, narrow ? 3 : 2] : [(words) => units(words, rate, narrow ? 11 : 17), 5, 3];
      while (left.length) {
        const parts = cut(left[0]), last = took.at(-1)?.at(-1);
        if (last && (last.stop !== undefined || took.length >= few || took.length + parts.length > most || (left[0][0].s - last.e) / rate > PAUSE)) break;
        // Um verso grande demais segue na próxima cena, dividido em partes parecidas.
        const n = parts.length > most ? Math.ceil(parts.length / Math.ceil(parts.length / most)) : parts.length;
        took.push(...parts.slice(0, n));
        left = n < parts.length ? [parts.slice(n).flat(), ...left.slice(1)] : left.slice(1);
        if (n < parts.length) break;
      }
      scenes.push({ path, seed: (seed + scenes.length * 31) >>> 0, lines: path === BLOCK ? took : [took.map((words) => ({ s: words[0].s, e: words.at(-1).e, text: joinWords(words), words }))] });
    }
    return scenes;
  }

  /* ── as entradas ──
     q vai de 1 a 0 e é de cada letra: a palavra se desenrola da primeira à última. Tudo em
     tamanhos de letra e graus, somado à pose da palavra parada. */
  const COMES = {
    ponto: (q) => ({ scale: 1 - 0.8 * q }),
    giro: (q, side) => ({ scale: 1 - 0.3 * q, yaw: 62 * side * q }),
    ergue: (q) => ({ scale: 1 - 0.2 * q, pitch: -60 * q, y: 0.45 * q }),
    leque: (q) => ({ scale: 1 - 0.35 * q, wide: 1 + 0.75 * q }),
    perto: (q, side, tight) => ({ scale: 1 + (tight ? 0.2 : 0.45) * q, haze: 1 }),
    queda: (q, side) => ({ scale: 1 - 0.2 * q, y: -0.5 * q, roll: 18 * side * q }),
    alterna: (q, side, tight, i) => ({ scale: 1 - 0.25 * q, y: (i % 2 ? 0.6 : -0.6) * q * (tight ? 0.6 : 1) }),
    centro: (q) => ({ scale: 1 - 0.6 * q }),
    desliza: (q, side, tight, i, way) => ({ x: (tight ? 0.4 : 1.1) * q * way, scale: 1 - 0.1 * q }),
    rola: (q, side) => ({ scale: 1 - 0.35 * q, turn: 75 * side * q }),
    porta: (q, side) => ({ scale: 1 - 0.15 * q, yaw: 88 * side * q, x: 0.2 * side * q }),
    dobra: (q) => ({ scale: 1 - 0.15 * q, pitch: 66 * q, y: -0.4 * q }),
    junta: (q, side, tight, i) => { const a = i * 2.4 + side; return { scale: 1 - 0.3 * q, x: 0.45 * q * Math.cos(a) * (tight ? 0.6 : 1), y: 0.45 * q * Math.sin(a), turn: 24 * side * q }; },
    aperta: (q) => ({ scale: 1 - 0.1 * q, wide: 1 - 0.55 * q }),
    ondula: (q, side, tight, i) => ({ scale: 1 - 0.3 * q, y: 0.55 * q * Math.sin(i * 1.1 + side), turn: 24 * q * Math.cos(i * 1.1 + side) }),
    pontas: (q) => ({ scale: 1 + (0.25 - 0.9 * (1 - q)) * q * (1 - q) - 0.45 * q }),
    volta: (q, side, tight, i, way) => ({ x: -(tight ? 0.35 : 0.8) * q * way, scale: 1 - 0.3 * q, yaw: -30 * way * q }),
    foco: () => ({ haze: 2.2 }),
  };
  const NAMES = Object.keys(COMES);
  // A ordem em que as letras chegam: da primeira à última, da última à primeira, do meio ou das pontas.
  const rank = (name, i, n) => {
    const out = Math.abs(i - (n - 1) / 2) * 1.6;
    return name === 'centro' ? out : name === 'pontas' ? (n - 1) * 0.8 - out : name === 'volta' ? n - 1 - i : i;
  };

  const corners = (b, pad) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const [x, y] = spin(i * (b.hw + pad), j * (b.hh + pad), b.roll); return [b.x + x, b.y + y]; });
  function apart(p, q) {
    for (const set of [p, q]) for (let i = 0; i < 4; i++) {
      const [a, b] = [set[i], set[(i + 1) % 4]], n = [b[1] - a[1], a[0] - b[0]];
      const [u, v] = [p, q].map((s) => s.map((o) => o[0] * n[0] + o[1] * n[1]));
      if (Math.max(...u) <= Math.min(...v) || Math.max(...v) <= Math.min(...u)) return true;
    }
    return false;
  }

  /* ── a nitidez da tela ──
     Sem placa de vídeo, a tela cheia pesa. Se a média dos quadros passa muito de 1/60 de
     segundo, a imagem fica um pouco menor. Quadros soltos atrasados não contam, porque a
     letra borrada aparece mais que eles. Com folga, a nitidez volta; se ela pesar de novo, a
     próxima tentativa demora mais. Se nem baixar parece adiantar, ela volta ao cheio por um
     instante e as duas medidas são comparadas: quando dão no mesmo, a causa é outra, como
     um monitor mais lento, e ela fica cheia. */
  function sharpness() {
    const STEPS = [1, 0.87, 0.75], FRAMES = 90, SLOW = 1 / 46;
    let level = 0, sum = 0, real = 0, count = 0, calm = 0, wait = 4, before = 0, low = 0, tried = false, helps = false, done = false;
    return {
      get value() { return STEPS[level]; },
      see(dt) {
        if (done || !(dt > 0.003) || dt > 0.25) return;
        sum += Math.min(dt, 0.05); // uma engasgada só não decide
        real += dt;
        if (++count < FRAMES) return;
        const mean = sum / count, each = real / count;
        sum = real = count = 0;
        if (low) {
          helps = each > low * 1.15;
          done = !helps && mean > SLOW;
          if (helps) level = STEPS.length - 1;
          low = 0;
          return;
        }
        if (mean <= SLOW) {
          if (level && ++calm >= wait) { level--; calm = 0; tried = true; }
          return;
        }
        calm = 0;
        if (tried) { wait = Math.min(32, wait * 2); tried = false; }
        if (!level) before = each;
        if (level < STEPS.length - 1) level++;
        else if (!helps && each > before * 0.85) { low = each; level = 0; }
      },
    };
  }

  /* ── as variações do desfecho ──
     Quatro escolhas por música, sorteadas pela letra: como as letras chegam, como a frase se
     arruma, por onde a luz passa e o desenho do brilho.

     Na chegada, a palavra viaja inteira, com um atraso pequeno de uma letra para a outra, para
     elas não se amontoarem. order diz a vez de cada palavra, de 0 a 1, late, quanto do tempo
     se reparte entre elas, e back, que as últimas letras saem antes. bend desvia o caminho: b
     vai de 0 a 1 e volta a 0, então a saída e o lugar final não mudam. side e y são frações do
     menor lado do quadro, spin gira tudo em volta do meio, turn gira a palavra, pull a leva
     para o meio e scale é o tamanho. */
  const ARRIVE = {
    reta: { order: (o) => o.n },
    volta: { back: true, order: (o) => 1 - o.n },
    arco: { order: (o) => o.n, bend: (b, o) => ({ side: 0.13 * b * (o.word % 2 ? 1 : -1), turn: 5 * b * (o.word % 2 ? 1 : -1) }) },
    centro: { order: (o) => o.r, bend: (b) => ({ scale: 1 - 0.18 * b }) },
    redemoinho: { order: (o) => 1 - o.r, bend: (b, o) => ({ spin: 16 * b * o.way }) },
    fundo: { late: 0.05, order: (o) => o.n, bend: (b) => ({ scale: 1 - 0.34 * b, pull: 0.16 * b }) },
    linhas: { late: 0.36, order: (o) => (o.lines < 2 ? o.n : (0.9 * o.line) / (o.lines - 1) + 0.1 * o.along) },
    onda: { late: 0.22, order: (o) => (o.x + 1) / 2, bend: (b) => ({ y: -0.12 * b, turn: -7 * b }) },
  };
  // A frase pronta: as linhas no meio, encostadas no começo, em degraus ou todas da mesma largura.
  const POSES = ['meio', 'lado', 'degraus', 'cheia'];
  // A luz: t conta desde que a primeira letra acende. x e y vão de -1 a 1 na frase, e r é a distância do meio.
  const LIGHTS = {
    letras: (t, o) => Model.finale(t, o.i, o.count),
    centro: (t, o) => pass(t, 1.5 * o.r),
    cruza: (t, o) => pass(t, 0.9 * (1 + o.x) + 0.35 * (1 + o.y), 6.4, 0.7, 1.5),
    palavras: (t, o) => pass(t, o.word * Math.min(0.42, 3 / o.words), 6.6),
    linhas: (t, o) => pass(t, 0.95 * o.line + 0.2 * o.along, Math.max(6, 0.95 * o.lines + 4.4)),
    vaivem: (t, o) => { const go = 1.1 * (1 + o.x), a = Model.gleam(t - go, 8.4, 0.8, 1.6), b = Model.gleam(t - 4.2 - 1.1 * (1 - o.x), 8.4, 0.8, 1.6); return Model.shine(t, 1 - (1 - a) * (1 - b), Model.hop(t - go)); },
    respira: (t, o) => Model.shine(t, Model.gleam(t - 0.35 * o.r, 4.8, 1.7, 2.6)),
    brasa: (t, o) => { const p = 0.5 - 0.5 * Math.cos(t * (0.9 + 0.5 * (o.i * 0.618 % 1)) + 6.283 * (o.i * 0.382 % 1)); return Model.shine(t, smooth(t / 1.6) * p * p); },
  };
  const pass = (t, wait, every, rise, fall) => (t < 0 ? null : Model.shine(t, Model.gleam(t - wait, every, rise, fall), Model.hop(t - wait)));
  for (const name of ['vaivem', 'respira', 'brasa']) { const own = LIGHTS[name]; LIGHTS[name] = (t, o) => (t < 0 ? null : own(t, o)); }
  /* O brilho: camadas em volta da letra, da mais fina para a mais larga. No rastro, a última é
     esticada para os lados, como a luz numa lente, e só aparece no clarão. */
  const HALOS = {
    luz: [{ blur: 12, force: 0.7 }, { blur: 42, force: 0.7 }, { blur: 100, force: 0.5 }],
    neon: [{ blur: 7, force: 0.95 }, { blur: 20, force: 0.85 }, { blur: 58, force: 0.4 }],
    nevoa: [{ blur: 34, force: 0.55 }, { blur: 80, force: 0.75 }, { blur: 125, force: 0.6 }],
    rastro: [{ blur: 10, force: 0.7 }, { blur: 38, force: 0.55 }, { blur: 46, force: 0.8, wide: 3.4, tall: 0.42, flash: true }],
  };
  const ENDS = { arrive: Object.keys(ARRIVE), pose: POSES, light: Object.keys(LIGHTS), halo: Object.keys(HALOS) };

  /* measure(texto) devolve as medidas da letra em 100 px. font é a mesma fonte, para o
     desenho, e canvas(w, h) cria um canvas; os testes só usam as contas. */
  function create({ list, width: W, height: H, rate = 1, size: scale = 1, measure, font = '', canvas = null, only = null, ends = null }) {
    const least = Math.min(W, H), low = Math.min(H, 1.1 * W);
    const VIEW = 0.95 * Math.max(W, H * 0.9), UNIT = VIEW / Model.DEPTH.view;
    const squat = Math.min(1, 1.78 * H / W); // num quadro baixo e largo, a perspectiva empurra a ponta da palavra para fora
    const shrink = Math.min(1, scale); // a letra já nasce no maior tamanho que cabe
    const shapes = new Map();
    function shape(text) {
      if (shapes.has(text)) return shapes.get(text);
      const chars = Model.linePieces(text).groups.flat();
      let done = '';
      const reach = () => measure(done).width + 100 * SPACE * (done.split(' ').length - 1);
      const own = chars.map((char) => { const from = reach(); done += char; return [char, from, reach(), measure(char)]; });
      const total = reach() / 100 + TIGHT * (chars.length - 1);
      const side = RTL.test(text) ? -1 : 1;
      const made = { width: total, side, letters: own.map(([char, from, to, m], i) => ({ char, x: side * ((from + to) / 200 + TIGHT * i - total / 2), box: [-(to - from) / 2 + 3, 35 - m.actualBoundingBoxAscent, (to - from) / 2 - 3, 35 + m.actualBoundingBoxDescent] })) };
      shapes.set(text, made);
      return made;
    }
    const eased = (off) => { const x = clamp(Math.abs(off), 0, 1); return x * x * (3 - 2 * x); };
    const some = (random, most) => most * (random() * 2 - 1);
    const make = (word, size, more) => { const form = shape(word.text); return { ...word, form, size, width: form.width * size, hw: form.width * size / 2, hh: size * 0.39, x: 0, y: 0, yaw: 0, pitch: 0, roll: 0, lean: 0, ...more }; };
    const wayOf = (words) => (RTL.test(words[0].text) ? -1 : 1);

    // No bloco: em que lado cada linha encosta. 0 esquerda, 1 direita, 2 meio.
    const LAYOUTS = [[0, 1, 2], [2, 2, 2], [0, 0, 0], [1, 2, 0], [0, 2, 1], [2, 0, 1], [1, 1, 1], [0, 1, 0]];
    // Quanto demora de um grupo de palavras ao próximo, do menor para o maior.
    const waits = (words) => words.slice(1).map((word, i) => (word.s - words[i].s) / rate).sort((a, b) => a - b);
    /* ── os movimentos ── cada um devolve as palavras no plano e um ponto da câmera por palavra */
    const PATHS = {
      voo([words], random) {
        const placed = [];
        let last = 0;
        words.forEach((word, i) => {
          const form = shape(word.text), side = last >= 0 ? -1 : 1, calm = random() < 0.25;
          const seen = last = side * (calm ? 4 : 9 + 14 * random());
          const size = Math.min(0.56 * least, 0.62 * W / form.width, 0.34 * H * squat / (Math.sin(Math.abs(seen) * RAD) * form.width / 2 + Math.cos(seen * RAD) * 0.39));
          const eye = { roll: some(random, 9), yaw: some(random, 9), pitch: some(random, 5) };
          const box = make(word, size, { roll: seen + eye.roll, yaw: (random() < 0.5 ? -1 : 1) * (calm ? 8 : 17 + 13 * random()) - eye.yaw, pitch: some(random, 8), lean: random() < 0.3 ? -0.2 : 0, eye });
          const from = placed[i - 1];
          if (from) {
            let best = null;
            for (const deg of [85, 30, 125, 55, 8, 160]) {
              const k = random();
              for (let far = 0.2 * least; far < 6 * W; far += 0.02 * least) {
                const at = spin(far, 0, deg + from.eye.roll);
                Object.assign(box, { x: from.x + at[0], y: from.y + at[1] });
                if (placed.every((other) => apart(corners(box, 0.03 * least), corners(other, 0.03 * least)))) {
                  const cost = far * (0.55 + 0.9 * k) * (Math.abs(box.x - from.x) > 0.62 * W ? 3 : 1);
                  if (!best || cost < best.cost) best = { cost, x: box.x, y: box.y };
                  break;
                }
              }
            }
            if (best) Object.assign(box, { x: best.x, y: best.y });
          }
          placed.push(box);
        });
        return { words: placed, calm: true, keys: placed.map((word, i) => {
          const before = placed[i - 1], pull = before ? 0.24 * clamp(1 - word.width / (0.7 * W), 0, 1) : 0;
          return { s: word.s, x: word.x + (before ? (before.x - word.x) * pull : 0), y: word.y + (before ? (before.y - word.y) * pull : 0), zoom: Math.log(0.95 + 0.1 * random()), ...word.eye };
        }) };
      },
      // Uma fita que sobe e desce; a câmera corre por ela, de lado.
      fita([words], random) {
        const placed = [], way = wayOf(words), flip = random() < 0.5 ? 1 : -1, high = 0.6 + 0.45 * random();
        let x = 0;
        words.forEach((word, i) => {
          const form = shape(word.text), side = i % 2 ? flip : -flip;
          const box = make(word, Math.min(0.5 * least, 0.48 * W / form.width), { roll: -side * (4 + 4 * random()), yaw: side * (12 + 10 * random()), pitch: some(random, 6) });
          if (i) x += way * (placed[i - 1].hw + box.hw + 0.045 * W);
          placed.push(Object.assign(box, { x, y: side * 0.13 * low * high * (0.8 + 0.3 * random()) }));
        });
        return { words: placed, keys: placed.map((word, i) => ({ s: word.s, x: word.x - (i ? way * Math.min(0.16 * W, 0.5 * (0.86 * W - word.width)) : 0), y: word.y * 0.55, zoom: Math.log(0.98), roll: word.roll * 0.5, yaw: -word.yaw * 0.3, pitch: 0 })) };
      },
      // Palavras empilhadas na mesma largura; a câmera desce, ou sobe, e se afasta.
      torre([words], random) {
        const placed = [], flip = random() < 0.5 ? 1 : -1, down = random() < 0.6 ? 1 : -1;
        let y = 0;
        words.forEach((word, i) => {
          const form = shape(word.text), size = Math.min(0.42 * H, 0.56 * W / form.width), side = i % 2 ? flip : -flip;
          if (i) y += (placed[i - 1].size + size) * 0.53 + 0.035 * low + 0.09 * Math.min(placed[i - 1].hw, form.width * size / 2);
          placed.push(make(word, size, { y: y * down, yaw: side * (13 + 8 * random()), pitch: some(random, 5), roll: side * 2.5 }));
        });
        return { words: placed, keys: placed.map((word, i) => {
          const top = placed[Math.max(0, i - 1)], tall = Math.abs(word.y - top.y) + (word.size + top.size) * 0.45;
          return { s: word.s, x: 0, y: (top.y - down * top.size * 0.45 + word.y + down * word.size * 0.45) / 2 + down * 0.03 * low, zoom: Math.log(Math.min(1.1, 0.88 * H / tall)), roll: (i % 2 ? -1 : 1) * 3, yaw: some(random, 5), pitch: 2 };
        }) };
      },
      // Uma roda: cada palavra fica na beirada, por fora ou por dentro, e a câmera gira com ela.
      roda([words], random) {
        const placed = [], inside = random() < 0.4 ? -1 : 1, R = (inside < 0 ? 0.95 : 0.72) * Math.max(W, 0.8 * low), way = wayOf(words);
        let angle = 0;
        words.forEach((word, i) => {
          const form = shape(word.text), box = make(word, Math.min(0.42 * least, 0.44 * W / form.width), { pitch: some(random, 6), yaw: some(random, 10) });
          if (i) angle += way * 2 * Math.atan((Math.max(placed[i - 1].hw, box.hw) + 0.03 * W) / (R - box.hh)) / RAD;
          placed.push(Object.assign(box, { roll: inside * angle, x: R * Math.sin(angle * RAD), y: -inside * R * Math.cos(angle * RAD) }));
        });
        return { words: placed, wheel: inside * R, turns: true, keys: placed.map((word) => ({ s: word.s, x: word.x, y: word.y, zoom: 0, roll: word.roll, yaw: some(random, 5), pitch: some(random, 3) })) };
      },
      // Cada palavra nasce pequena embaixo da outra, ou em cima, e a câmera entra nela.
      mergulho([words], random) {
        const placed = [], down = random() < 0.65 ? 1 : -1;
        let [x, y, k] = [0, 0, 1];
        words.forEach((word, i) => {
          const form = shape(word.text), seen = Math.min(0.46 * least, 0.54 * W / form.width), box = make(word, seen * k, { yaw: some(random, 12), pitch: some(random, 7), roll: some(random, 5), seen });
          if (i) { const last = placed[i - 1]; y = last.y + down * (last.size * 0.5 + box.size * 0.7 + 0.03 * low * k + 0.06 * box.hw); x = last.x + some(random, 0.5) * last.hw; }
          placed.push(Object.assign(box, { x, y, k }));
          k *= 0.5;
        });
        return { words: placed, dive: true, keys: placed.map((word) => ({ s: word.s, x: word.x, y: word.y, zoom: -Math.log(word.k), roll: word.roll * 0.4, yaw: 0, pitch: 0 })) };
      },
      // O contrário: cada palavra é maior que a de cima, e a câmera se afasta.
      afastar([words], random) {
        const placed = [], down = random() < 0.65 ? 1 : -1;
        let [y, k] = [0, 1];
        words.forEach((word, i) => {
          const form = shape(word.text), seen = Math.min(0.42 * least, 0.7 * W / form.width), box = make(word, seen * k, { yaw: some(random, 14), pitch: some(random, 6), roll: some(random, 3) });
          if (i) y += down * (placed[i - 1].size * 0.5 + box.size * 0.62 + 0.12 * Math.min(placed[i - 1].hw, box.hw));
          placed.push(Object.assign(box, { y, k, seen }));
          k *= 1.55;
        });
        return { words: placed, keys: placed.map((word, i) => ({ s: word.s, x: 0, y: word.y - (i ? down * 0.13 * low * word.k : 0), zoom: -Math.log(word.k), roll: (i % 2 ? -1 : 1) * 2, yaw: some(random, 5), pitch: 0 })) };
      },
      // Um anel de palavras em volta de um eixo; a da vez fica de frente e a anterior vira de costas.
      carrossel([words], random) {
        const way = wayOf(words), tilt = random() < 0.5 ? 1 : -1, step = 58 + 10 * random();
        const placed = words.map((word, i) => make(word, Math.min(0.44 * least, 0.54 * W / shape(word.text).width), { radius: 0.48 * W, y: (i % 2 ? 1 : -1) * 0.07 * low, roll: (i % 2 ? 1 : -1) * 3, angle: way * i * step }));
        return { words: placed, keys: placed.map((word) => ({ s: word.s, x: 0, y: word.y * 0.6, zoom: 0, roll: word.roll * 0.4, yaw: 0, pitch: 4 * tilt, orbit: word.angle })) };
      },
      // O mesmo anel deitado: as palavras rolam de baixo para cima, ou de cima para baixo.
      tambor([words], random) {
        const way = random() < 0.6 ? 1 : -1, step = 58 + 10 * random();
        const placed = words.map((word, i) => make(word, Math.min(0.42 * least, 0.6 * W / shape(word.text).width), { drum: true, radius: 0.42 * low + 0.1 * W, roll: some(random, 4), yaw: some(random, 8), angle: way * i * step }));
        return { words: placed, keys: placed.map((word) => ({ s: word.s, x: 0, y: 0, zoom: 0, roll: 0, yaw: some(random, 6), pitch: 0, orbit: word.angle })) };
      },
      // Uma escada: a câmera desce, ou sobe, na diagonal.
      degraus([words], random) {
        const placed = [], way = wayOf(words), down = random() < 0.6 ? 1 : -1, lean = down * way * (3 + 3 * random());
        let [x, y] = [0, 0];
        words.forEach((word, i) => {
          const box = make(word, Math.min(0.44 * least, 0.5 * W / shape(word.text).width), { roll: lean, yaw: (i % 2 ? 1 : -1) * (8 + 8 * random()), pitch: some(random, 6) });
          if (i) { const last = placed[i - 1]; x += way * (last.hw + 0.55 * box.hw); y += down * (0.44 * (last.size + box.size) + 0.05 * low + 0.05 * box.hw); }
          placed.push(Object.assign(box, { x, y }));
        });
        return { words: placed, keys: placed.map((word, i) => ({ s: word.s, x: word.x - (i ? way * Math.min(0.12 * W, 0.4 * (0.86 * W - word.width)) : 0), y: word.y - (i ? down * 0.1 * low : 0), zoom: Math.log(0.97), roll: 0, yaw: -word.yaw * 0.3, pitch: some(random, 3) })) };
      },
      // Uma espiral que abre: cada palavra vira um pouco mais, e a câmera gira com ela.
      espiral([words], random) {
        const placed = [], way = wayOf(words), step = 26 + 10 * random();
        let [x, y, angle] = [0, 0, 0];
        words.forEach((word, i) => {
          const box = make(word, Math.min(0.42 * least, 0.5 * W / shape(word.text).width), { yaw: some(random, 9), pitch: some(random, 6) });
          if (i) {
            const last = placed[i - 1], from = spin(way * (last.hw + 0.02 * W), 0, angle);
            angle += way * step;
            const to = spin(way * (box.hw + 0.02 * W + 0.25 * box.size), 0.3 * box.size, angle);
            x += from[0] + to[0];
            y += from[1] + to[1];
          }
          placed.push(Object.assign(box, { x, y, roll: angle }));
        });
        return { words: placed, turns: true, keys: placed.map((word, i) => ({ s: word.s, x: word.x, y: word.y, zoom: Math.log(0.96), roll: word.roll - (i ? way * 5 : 0), yaw: some(random, 5), pitch: some(random, 3) })) };
      },
      // Uma parede de cada lado: a palavra da vez fica no fundo, a câmera anda até ela e passa.
      corredor([words], random) {
        const placed = [], first = random() < 0.5 ? 1 : -1, way = wayOf(words);
        let [x, y, k] = [0, 0, 1];
        words.forEach((word, i) => {
          const form = shape(word.text), side = i % 2 ? first : -first, seen = Math.min(0.42 * least, 0.46 * W / form.width);
          const box = make(word, seen * k, { yaw: -side * (16 + 8 * random()), pitch: some(random, 5), roll: some(random, 4), seen });
          if (i) { const last = placed[i - 1]; x = last.x + way * (last.hw + box.hw + 0.03 * W * k); y = last.y + some(random, 0.25) * last.size; }
          placed.push(Object.assign(box, { x, y, k }));
          k *= 0.6;
        });
        return { words: placed, dive: true, keys: placed.map((word) => ({ s: word.s, x: word.x, y: word.y, zoom: -Math.log(word.k), roll: 0, yaw: -word.yaw * 0.25, pitch: 0 })) };
      },
      // Palavras penduradas em cordas cada vez maiores; a câmera balança de um lado para o outro.
      pendulo([words], random) {
        const placed = [], first = random() < 0.5 ? 1 : -1, swing = 9 + 5 * random();
        let R = 0.8 * Math.max(W, low);
        words.forEach((word, i) => {
          const box = make(word, Math.min(0.42 * least, 0.54 * W / shape(word.text).width), { yaw: some(random, 10), pitch: some(random, 6) });
          const angle = (i % 2 ? first : -first) * swing * (0.8 + 0.3 * random());
          if (i) R += 0.5 * (placed[i - 1].size + box.size) + 0.05 * low + 0.16 * Math.min(placed[i - 1].hw, box.hw);
          placed.push(Object.assign(box, { roll: -angle, x: angle / swing * 0.13 * W, y: R * Math.cos(angle * RAD) }));
        });
        return { words: placed, turns: true, keys: placed.map((word, i) => ({ s: word.s, x: word.x * 0.6, y: word.y - (i ? 0.08 * low : 0), zoom: Math.log(0.96), roll: word.roll * 0.45, yaw: some(random, 5), pitch: some(random, 3) })) };
      },
      // Um chão inclinado: o que já foi cantado se afasta para o horizonte.
      ladeira([words], random) {
        const placed = [], tilt = 24 + 8 * random(), side = random() < 0.5 ? 1 : -1;
        let y = 0;
        words.forEach((word, i) => {
          const box = make(word, Math.min(0.42 * least, 0.6 * W / shape(word.text).width), { pitch: some(random, 3), roll: some(random, 2) });
          if (i) y += 0.56 * (placed[i - 1].size + box.size) + 0.03 * low;
          placed.push(Object.assign(box, { x: (i % 2 ? 1 : -1) * Math.min(0.06 * W, 0.4 * (0.86 * W - box.width)), y }));
        });
        return { words: placed, keys: placed.map((word, i) => ({ s: word.s, x: word.x * 0.5, y: word.y - (i ? 0.12 * low : 0), zoom: Math.log(0.98), roll: 0, yaw: side * (i % 2 ? 7 : -4), pitch: tilt })) };
      },
      // Cada palavra começa onde a outra acaba, virada para outro lado; a câmera vira junto.
      esquina([words], random) {
        const placed = [], way = wayOf(words);
        // Quanto mais rápida a voz, menor a curva, para a câmera não rodar demais.
        const times = waits(words), bend = 24 + 10 * random() + 24 * clamp(((times[times.length >> 1] ?? 1) - 0.6) / 0.8, 0, 1);
        let [x, y, angle, turn] = [0, 0, 0, random() < 0.5 ? 1 : -1];
        words.forEach((word, i) => {
          const box = make(word, Math.min(0.42 * least, 0.5 * W / shape(word.text).width), { yaw: some(random, 8), pitch: some(random, 6) });
          if (i) {
            const last = placed[i - 1], from = spin(way * (last.hw + 0.5 * box.size + 0.02 * W), 0, angle);
            angle += turn * bend;
            const to = spin(way * (box.hw + 0.25 * last.size), 0, angle);
            x += from[0] + to[0];
            y += from[1] + to[1];
            turn = -turn;
          }
          placed.push(Object.assign(box, { x, y, roll: angle }));
        });
        return { words: placed, turns: true, keys: placed.map((word) => ({ s: word.s, x: word.x, y: word.y, zoom: Math.log(0.96), roll: word.roll, yaw: some(random, 5), pitch: some(random, 3) })) };
      },
      // Uma linha só, em cima de uma onda que não para; a câmera corre junto.
      onda([words], random) {
        const size = Math.min(0.3 * least, ...words.map((word) => 0.62 * W / shape(word.text).width)), high = (0.07 + 0.035 * random()) * Math.min(H, 0.7 * W), phase = 6 * random();
        const placed = [], way = wayOf(words), pull = 2 * Math.PI / ((0.9 + 0.3 * random()) * W);
        let x = 0;
        words.forEach((word, i) => {
          const box = make(word, size, { yaw: some(random, 6) });
          if (i) x += way * (placed[i - 1].hw + box.hw + 0.42 * size);
          placed.push(Object.assign(box, { x }));
        });
        return { words: placed, wave: (at, sway) => { const a = at * pull - sway * 1.5 + phase; return { y: high * Math.sin(a), deg: Math.atan(high * pull * Math.cos(a)) / RAD }; },
          keys: placed.map((word, i) => ({ s: word.s, x: word.x - (i ? way * Math.min(0.14 * W, 0.5 * (0.86 * W - word.width)) : 0), y: 0, zoom: 0, roll: 0, yaw: some(random, 6), pitch: some(random, 3) })) };
      },
      /* Os movimentos daqui até o bloco dizem, em place(), onde a palavra está conforme a volta
         da câmera: at é o número da palavra da vez, e vai de uma para a outra sem parar. Quando
         a saída é diferente da chegada, eased() faz a palavra da vez passar parada pelo meio. */
      // Uma caixa com uma palavra em cada face. Ela vira de lado, depois de cima para baixo.
      cubo([words], random) {
        const first = random() < 0.5, ways = words.map(() => (random() < 0.5 ? -1 : 1));
        // Com duas palavras perto uma da outra, ela gira sempre para o mesmo lado, sem parar em cada face.
        const quick = waits(words)[0] < 0.75, turns = words.map((word, i) => ({ side: !quick && (i % 2 === 0) === first, way: ways[quick ? 0 : i] }));
        const wide = 0.34 * W, tall = 0.3 * low + 0.05 * W, tilt = random() < 0.5 ? 1 : -1;
        const placed = words.map((word, n) => make(word, Math.min(0.42 * least, 0.54 * W / shape(word.text).width), { n, roll: some(random, 3) }));
        return { words: placed, calm: true, keys: placed.map((word) => ({ s: word.s, x: 0, y: 0, zoom: 0, roll: 0, yaw: some(random, 7), pitch: 4 * tilt, orbit: word.n })), place(word, at) {
          const off = clamp(word.n - at, -1, 1), { side, way } = turns[off > 0 ? word.n : Math.min(word.n + 1, turns.length - 1)];
          const go = quick ? off : Math.sign(off) * eased(off), angle = 90 * go * way, [s, c] = [Math.sin(angle * RAD), Math.cos(angle * RAD)], near = 1 - smooth((Math.abs(go) - 0.24) / 0.68);
          return side ? { x: wide * s, y: 0, z: wide * (c - 1), yaw: -FACE * angle, pitch: 0, near } : { x: 0, y: tall * s, z: tall * (c - 1), yaw: 0, pitch: -SPIN * angle, near };
        } };
      },
      // Uma escada em caracol: as palavras dão a volta num eixo em pé e descem, ou sobem.
      helice([words], random) {
        const way = wayOf(words), down = random() < 0.65 ? 1 : -1, step = 50 + 8 * random(), R = 0.46 * W, high = 0.3 * low;
        const placed = words.map((word, n) => make(word, Math.min(0.4 * least, 0.5 * W / shape(word.text).width), { n, roll: way * down * (3 + 2 * random()), pitch: some(random, 4) }));
        return { words: placed, calm: true, keys: placed.map((word) => ({ s: word.s, x: 0, y: 0, zoom: 0, roll: 0, yaw: some(random, 4), pitch: -3 * down, orbit: word.n })), place(word, at) {
          const off = word.n - at, angle = way * step * off, [s, c] = [Math.sin(angle * RAD), Math.cos(angle * RAD)];
          return { x: R * s, y: down * high * off, z: R * (c - 1), yaw: -FACE * angle, pitch: 0, face: Math.abs(off * step) > 150 ? -1 : c };
        } };
      },
      // Uma órbita vista de cima, ou de baixo: o que já foi cantado passa por trás, sempre de frente para quem lê.
      orbita([words], random) {
        const way = wayOf(words), up = random() < 0.7 ? 1 : -1, step = 64 + 6 * random(), R = 0.52 * W, tilt = 0.5 + 0.06 * random();
        const placed = words.map((word, n) => make(word, Math.min(0.4 * least, 0.44 * W / shape(word.text).width), { n, yaw: some(random, 8), pitch: some(random, 5), roll: some(random, 3) }));
        return { words: placed, calm: true, keys: placed.map((word) => ({ s: word.s, x: 0, y: 0, zoom: 0, roll: some(random, 2), yaw: some(random, 4), pitch: 0, orbit: word.n })), place(word, at) {
          const angle = way * step * (word.n - at), [s, c] = [Math.sin(angle * RAD), Math.cos(angle * RAD)];
          return { x: R * s, y: -up * tilt * R * (1 - c), z: R * (c - 1), yaw: -FACE * 16 * s, pitch: 0, near: 0.22 + 0.78 * smooth((c + 0.2) / 1.1) };
        } };
      },
      // Uma fila de dominós: a palavra cantada tomba para a frente e mostra a de trás.
      domino([words], random) {
        const side = random() < 0.5 ? 1 : -1, high = 0.44 * low, deep = 0.5 * Math.max(W, low);
        const placed = words.map((word, n) => make(word, Math.min(0.44 * least, 0.56 * W / shape(word.text).width), { n, yaw: some(random, 10), roll: some(random, 3) }));
        return { words: placed, calm: true, keys: placed.map((word) => ({ s: word.s, x: 0, y: 0, zoom: 0, roll: 0, yaw: some(random, 5), pitch: 0, orbit: word.n })), place(word, at) {
          const off = word.n - at, lane = side * (word.n % 2 ? 1 : -1) * 0.05 * W * eased(off);
          if (off >= 0) { const far = Math.min(off, 1); return { x: lane, y: -0.5 * high * far, z: -deep * far * far, yaw: 0, pitch: 0, near: 1 }; }
          // Tomba em volta do pé, começando devagar: desce no mesmo passo em que chegou, sem parar no meio.
          const go = Math.min(-off, 1), angle = 90 * go * go, [s, c] = [Math.sin(angle * RAD), Math.cos(angle * RAD)], foot = 0.45 * word.size;
          return { x: lane, y: high * (0.5 * go + 0.3 * go * go) + foot * (1 - c), z: foot * s, yaw: 0, pitch: -SPIN * angle, near: 1 - smooth((go - 0.12) / 0.86) };
        } };
      },
      // Um ponteiro: as palavras saem de um centro só, como raios, e a câmera gira em volta dele.
      ponteiro([words], random) {
        const way = wayOf(words), down = random() < 0.65 ? 1 : -1, step = 40 + 8 * random();
        const sizes = words.map((word) => Math.min(0.37 * least, 0.48 * W / shape(word.text).width)), hub = 0.52 * Math.max(...sizes) / Math.sin(step / 2 * RAD), R = hub + 0.25 * W;
        const placed = words.map((word, i) => {
          const box = make(word, sizes[i], { yaw: some(random, 7), pitch: some(random, 5) }), angle = way * down * step * i;
          const [x, y] = spin(way * (hub + 0.5 * box.hw + 0.125 * W), 0, angle);
          return Object.assign(box, { x, y, roll: angle });
        });
        return { words: placed, turns: true, calm: true, hand: way * R, keys: placed.map((word) => ({ s: word.s, x: word.x, y: word.y, zoom: 0, roll: word.roll, yaw: some(random, 4), pitch: some(random, 3) })) };
      },
      // Uma folha dobrada em sanfona: a dobra da vez se abre, e as outras se fecham.
      sanfona([words], random) {
        const first = random() < 0.5 ? 1 : -1, down = random() < 0.65 ? 1 : -1, FOLD = 58;
        const placed = words.map((word, n) => make(word, Math.min(0.46 * least, 0.62 * W / shape(word.text).width), { n, yaw: some(random, 9), roll: some(random, 2.5) }));
        const fold = (n, at) => FOLD * smooth(Math.abs(n - at)), tall = (n, at) => 1.14 * placed[n].size * Math.cos(fold(n, at) * RAD);
        // Os meios das dobras, somados a partir da primeira.
        const middles = (at) => { let y = 0; return placed.map((word, n) => { const own = tall(n, at); y += own; return y - own / 2; }); };
        return { words: placed, calm: true, keys: placed.map((word) => ({ s: word.s, x: 0, y: -down * 0.05 * low, zoom: 0, roll: 0, yaw: some(random, 5), pitch: 0, orbit: word.n })), place(word, at) {
          const all = middles(at), from = clamp(Math.floor(at), 0, all.length - 1), to = Math.min(from + 1, all.length - 1), open = fold(word.n, at);
          const eye = all[from] + (all[to] - all[from]) * smooth(at - from), off = Math.abs(word.n - at);
          return { x: 0, y: down * (all[word.n] - eye), z: -0.5 * word.size * Math.sin(open * RAD), yaw: 0, pitch: SPIN * open * first * (word.n % 2 ? 1 : -1), near: 1 - 0.8 * smooth((off - 0.3) / 1.5) };
        } };
      },
      // Algumas linhas. Cada uma vira para um lado, com o movimento dela, e as palavras balançam dentro.
      bloco(lines, random, seed) {
        const space = 0.36, step = 1.24;
        const gapAfter = (word, i, line) => (i < line.length - 1 ? (word.gap ? space : 0.06) : 0);
        const wide = lines.map((line) => line.reduce((sum, word, i) => sum + shape(word.text).width + gapAfter(word, i, line), 0));
        const size = Math.min(0.83 * W / Math.max(...wide), 0.21 * H, 0.78 * H / (lines.length * step)), all = Math.max(...wide) * size;
        const voiced = lines.flat(), quick = (voiced.at(-1).s - voiced[0].s) / rate / Math.max(1, voiced.length - 1) < 0.3;
        const placed = [], keys = [], mid = (lines.length - 1) / 2;
        let [left, right] = [Infinity, -Infinity];
        lines.forEach((line, n) => {
          const way = wayOf(line), start = [-all / 2, all / 2 - wide[n] * size, -wide[n] * size / 2][LAYOUTS[Math.floor(seed / 7) % LAYOUTS.length][n % 3]];
          let x = way > 0 ? start : start + wide[n] * size;
          line.forEach((word, i) => {
            const box = make(word, size, { y: (n - mid) * step * size, line: n, timed: true });
            box.x = x + way * box.hw;
            box.front = Model.reach(size, box.width, UNIT);
            placed.push(box);
            if (!quick || !i) {
              const from = quick ? start : box.x - box.hw, to = quick ? start + wide[n] * size : box.x + box.hw;
              [left, right] = [Math.min(left, from), Math.max(right, to)];
              keys.push({ s: word.s, early: 0.12, x: (left + right) / 2, y: (n / 2 - mid) * step * size, zoom: Math.log(Math.min(1.24, 0.78 * W / (right - left), 0.92 * H / ((n + 1) * step * size))), roll: 0, yaw: 0, pitch: 0 });
            }
            x += way * (box.width + gapAfter(word, i, line) * size);
          });
        });
        const force = 32, own = 1;
        return { words: placed, keys, force, own, rows: Model.splitRows(placed, seed % 1000, UNIT, W / 2 - 0.02 * W, own, force) };
      },
    };

    /* Uma cena só é montada quando está perto de aparecer. */
    const film = cast(list, { rate, narrow: H > W, only }).map((scene) => ({ ...scene, flat: scene.path === BLOCK ? scene.lines.flat() : scene.lines[0].flatMap((unit) => unit.words) }));
    /* Uma entrada só volta depois de outras seis, também de uma cena para a outra. A do
       ponto não fecha a cena, porque a palavra some logo depois de nascer. */
    if (film.length) {
      const next = shuffler(NAMES, seeded(film[0].seed ^ 0x5bd1e995), 6);
      for (const scene of film) scene.names = scene.flat.map((word, i) => {
        let name = next();
        while (name === 'ponto' && i && i === scene.flat.length - 1) name = next();
        return name;
      });
    }
    function lay(scene) {
      if (scene.words) return scene;
      const random = seeded(scene.seed), made = PATHS[scene.path](scene.lines, random, scene.seed);
      const close = Math.exp(Math.max(...made.keys.map((key) => key.zoom)));
      // O grupo dá o lugar; as palavras dele voltam a ser uma por uma.
      if (scene.path !== BLOCK) made.words = made.words.flatMap((unit) => {
        let done = '', count = 0;
        return unit.words.map((word) => {
          const form = shape(word.text), at = measure(done).width / 100 + TIGHT * count + SPACE * (done.split(' ').length - 1);
          done += word.text + (word.gap ? ' ' : '');
          count += form.letters.length + (word.gap ? 1 : 0);
          return { ...unit, ...word, form, width: form.width * unit.size, hw: form.width * unit.size / 2, ox: unit.form.side * (at + form.width / 2 - unit.form.width / 2) * unit.size };
        });
      });
      made.words.forEach((word, i) => {
        const name = scene.names[i];
        Object.assign(word, { come: COMES[name], name, side: random() < 0.5 ? -1 : 1, tempo: 0.75 + 0.5 * random(), from: 6.3 * random(), sharp: (word.seen || word.size * close) * shrink });
      });
      Object.assign(scene, made, { phase: 40 * random(), away: random() < 0.6 ? 0.35 + 0.25 * random() : -0.3 - 0.2 * random(), drift: spin(0.12 * W * random(), 0, 360 * random()) });
      retime(scene);
      if (scene === film.at(-1)) closing(scene);
      return scene;
    }

    /* ── o tempo ──
       As cenas guardam segundos da música. O movimento conta no relógio de quem ouve, então
       mudar a velocidade só refaz estas contas, e nada sai do lugar. */
    let pace = rate;
    let part = [-Infinity, Infinity];
    const inPart = (scene) => scene.flat.at(-1).s >= part[0] && scene.flat[0].s <= part[1];
    function retime(scene) {
      for (const word of scene.words) { word.t = word.s / pace; word.end = word.e / pace; }
      scene.keys.forEach((key, n) => { key.until = scene.keys[n + 1]?.s ?? Infinity; });
      for (const key of scene.keys) { key.t = key.s / pace - (key.early || 0); key.rest = scene.calm ? scene.words.findLast((word) => word.s < key.until).t : key.t; }
    }
    function tune(next, force = false) {
      if (next === pace && !force) return;
      pace = next;
      for (const scene of film) {
        const { flat } = scene, waits = flat.slice(1).map((word, i) => (word.s - flat[i].s) / pace).sort((a, b) => a - b);
        // Na voz rápida, a entrada encurta junto.
        scene.pace = clamp((waits[Math.floor(waits.length / 2)] ?? 1) / 0.34, 0.75, 1);
        scene.from = flat[0].s / pace - EARLY * scene.pace;
        if (scene.words) retime(scene);
      }
      for (const scene of film) { scene.leave = null; scene.enter = 0; }
      film.forEach((scene, n) => {
        const last = scene.flat.at(-1), t = last.s / pace;
        const after = film[n + 1];
        const next = Math.min(after && after.flat[0].s <= part[1] ? after.from : Infinity, last.stop === undefined ? Infinity : last.stop / pace - 0.15);
        if (next === Infinity) { Object.assign(scene, { exit: EXIT, gone: Infinity }); return; }
        // A última palavra fica um instante inteira na tela, mesmo que a próxima cena já venha chegando.
        scene.exit = clamp((next - t) * 0.75, 0.42, EXIT);
        scene.gone = Math.max(next + OVERLAP, t + clamp((next - t) * 0.6, 0.12, 0.2) + scene.exit);
        // Sem pausa entre as duas, a que sai anda e a outra vem atrás, sem nascer em cima dela.
        if (!after || next !== after.from) return;
        scene.leave = { at: after.from, force: clamp((scene.gone - after.from - 0.12) / 0.2, 0, 1) };
        if (inPart(scene)) after.enter = scene.leave.force;
      });
    }
    tune(rate, true);
    /* O vídeo mostra só um trecho, em segundos da música, com as mesmas cenas da letra
       inteira: mudar o corte não troca os movimentos. */
    function limit(from, until) {
      if (from === part[0] && until === part[1]) return;
      part = [from, until];
      for (const scene of film) scene.closing = null; // as escolhas do desfecho dependem do que aparece
      tune(pace, true);
    }

    /* ── a câmera ──
       Anda sem frear de uma palavra à outra: os trechos se emendam, e as emendas são
       arredondadas. glide é a rampa de um trecho com as pontas redondas. */
    const ROUND = 0.42;
    const LAG = { ponteiro: 0.24, orbita: 0.14, mergulho: 0.3, corredor: 0.2, roda: 0.32, espiral: 0.26, esquina: 0.24, onda: 0.24 };
    const RAMP = { cubo: 0.9, domino: 0.9, esquina: 1.1, sanfona: 1.1, orbita: 1.05, espiral: 0.72, roda: 0.72, fita: 0.7 };   // segundos que a câmera leva de uma palavra à outra
    const glide = (x) => (x <= -ROUND ? 0 : x >= ROUND ? x : (x + ROUND) ** 2 / (4 * ROUND) - ROUND / (2 * Math.PI ** 2) * (Math.cos(Math.PI * x / ROUND) + 1));
    const PARTS = ['x', 'y', 'zoom', 'roll', 'yaw', 'pitch', 'orbit'];
    const FACE = Math.sign(Model.rotate({ x: 1, y: 0 }, { yaw: 30, pitch: 0, roll: 0 }).z) || 1;
    const SPIN = Math.sign(Model.rotate({ x: 0, y: 1 }, { yaw: 0, pitch: 30, roll: 0 }).z) || 1;
    function eye(scene, time, sway) {
      const at = Object.fromEntries(PARTS.map((part) => [part, scene.keys[0][part] || 0]));
      const lag = LAG[scene.path] ?? 0.18;
      for (let i = 1; i < scene.keys.length; i++) {
        const [a, b] = [scene.keys[i - 1], scene.keys[i]];
        if (b.s > part[1]) break; // no vídeo, a palavra depois do corte não aparece: a câmera fica
        const ramp = RAMP[scene.path] ?? 0.62;
        // Com calm, a câmera espera a última palavra do grupo antes de partir.
        const to = b.t, from = Math.min(to - 0.05, Math.max(a.t, to - ramp, Math.min(a.rest, to - 0.58 * ramp)));
        const p = (glide(time - lag - from) - glide(time - lag - to)) / (to - from);
        if (p > 0) for (const part of PARTS) at[part] += ((b[part] || 0) - (a[part] || 0)) * p;
      }
      if (scene.wheel) { at.x = scene.wheel * Math.sin(at.roll * RAD); at.y = -scene.wheel * Math.cos(at.roll * RAD); }
      if (scene.hand) [at.x, at.y] = spin(scene.hand, 0, at.roll);
      if (scene.wave) at.y += scene.wave(at.x, sway).y * 0.6;
      const t = sway + scene.phase, live = scene.path === BLOCK ? 0.3 : 1;
      at.roll += 1.5 * Math.sin(t * 0.9) * live;
      at.yaw += 4 * Math.sin(t * 0.7 + 1) * live;
      at.pitch += 1.8 * Math.sin(t * 0.55) * live;
      at.zoom += 0.025 * Math.sin(t * 0.6) * live + Math.log(shrink);
      return at;
    }
    // Onde a palavra está parada neste instante: o lugar dela mais o balanço, maior enquanto é cantada.
    function stand(scene, word, time, sway, cam) {
      const loud = Model.voicing(word, time), live = 0.45 + 0.55 * loud, t = sway * word.tempo * 1.5 + word.from;
      if (scene.place) {
        const at = scene.place(word, cam.orbit);
        const turn = { yaw: word.yaw + at.yaw + 5 * Math.sin(t) * live, pitch: word.pitch + at.pitch + 4 * Math.sin(t * 0.83 + 1) * live, roll: word.roll + 1.5 * Math.sin(t * 0.71) * live };
        const spot = Model.rotate({ x: word.ox, y: 0 }, turn);
        return { ...at, ...turn, x: at.x + spot.x, y: at.y + spot.y, z: at.z + spot.z };
      }
      if (word.drum) {
        const angle = word.angle - cam.orbit, a = angle * RAD;
        const turn = { yaw: word.yaw + 5 * Math.sin(t) * live, pitch: -SPIN * angle + 4 * Math.sin(t * 0.83 + 1) * live, roll: word.roll + 1.5 * Math.sin(t * 0.71) * live };
        const spot = Model.rotate({ x: word.ox, y: 0 }, turn);
        return { x: spot.x, y: word.radius * Math.sin(a) + spot.y, z: word.radius * (Math.cos(a) - 1) + spot.z, face: Math.cos(a), ...turn };
      }
      if (scene.path === 'carrossel') {
        const angle = word.angle - cam.orbit, a = angle * RAD;
        const turn = { yaw: -FACE * angle + 4 * Math.sin(t) * live, pitch: 4 * Math.sin(t * 0.83 + 1) * live, roll: word.roll + 1.5 * Math.sin(t * 0.71) * live };
        const spot = Model.rotate({ x: word.ox, y: 0 }, turn);
        return { x: word.radius * Math.sin(a) + spot.x, y: word.y + spot.y, z: word.radius * (Math.cos(a) - 1) + spot.z, face: Math.cos(a), ...turn };
      }
      if (scene.rows) {
        const row = word.row, turn = Model.rowTurn(row, sway + scene.phase, Math.min(scene.force, row.limit), scene.own);
        const own = Model.wordTurn(word, turn, sway, scene.force, loud);
        const spot = Model.rotate({ x: word.x - row.x, y: word.y - row.y }, turn);
        return { x: row.x + turn.x * word.size + spot.x, y: row.y + turn.y * word.size + spot.y + own.bob, z: turn.z * UNIT * 0.5 + spot.z + word.front * 0.6 * Model.lift(word, time), yaw: own.yaw, pitch: own.pitch, roll: own.roll };
      }
      const wave = (speed, from) => Math.sin(t * speed + from) * live;
      const spot = Model.rotate({ x: word.ox, y: 0 }, word);
      // No ponteiro, o que já passou se apaga conforme se afasta da palavra da vez.
      const near = scene.hand ? 1 - 0.72 * smooth((Math.abs(word.roll - cam.roll) - 14) / 40) : undefined;
      return { near, x: word.x + spot.x, y: word.y + spot.y + 0.022 * word.size * wave(1.13, 1.3), z: spot.z, yaw: word.yaw + 7 * wave(1, 0), pitch: word.pitch + 5 * wave(0.83, 1.7), roll: word.roll + 1.8 * wave(0.71, 0.6) };
    }
    /* A troca de cena. flow é o lado para onde a cena cresce: 1, para baixo, e a seguinte entra
       por baixo; -1, o contrário. O espaço entre as duas é o que falta para uma não cobrir a outra. */
    const flow = (scene) => scene.flow ?? (scene.path !== BLOCK && scene.keys.length > 1 && scene.keys.at(-1).y < scene.keys.at(-2).y - 1 ? -1 : 1);
    const half = (word) => 0.39 * word.sharp / shrink;
    // Quanto a palavra passa do meio da tela para o lado way, com a câmera parada em key.
    const reach = (scene, word, key, way) => half(word) + (scene.place || scene.wheel || scene.hand || scene.wave ? 0 : way * (word.y - key.y) * Math.exp(key.zoom));
    function space(from, to) {
      const way = flow(from), key = from.keys.at(-1), next = half(to.words[0]);
      const old = from.path === BLOCK ? Math.max(...from.words.map((word) => word.y + word.hh - key.y)) * Math.exp(key.zoom) : reach(from, from.words.at(-1), key, way);
      const need = Math.max(0.24 * low, old + reach(to, to.words[0], to.keys[0], -way) + 0.06 * low);
      return { leave: Math.min(need, 0.6 * low), enter: Math.min(need, H / 2 - next - 0.03 * low) };
    }
    function swap(scene, time) {
      const n = film.indexOf(scene), before = film[n - 1], after = film[n + 1];
      let y = 0;
      if (scene.enter && time < scene.from + SWAP) { lay(before); y += flow(before) * scene.enter * space(before, scene).enter * (1 - smooth((time - scene.from) / SWAP)); }
      if (scene.leave?.force && time > scene.leave.at) { lay(after); y -= flow(scene) * scene.leave.force * space(scene, after).leave * smooth((time - scene.leave.at) / SWAP); }
      return y;
    }
    // Quanto da palavra se vê, de 1, de frente, a 0, de perfil. No canto da tela, ela vira de perfil antes.
    function facing(x, y, pose, cam, zoom) {
      const { a, b, c, d, scale } = Model.project({ x, y, z: pose.z * zoom }, cam, VIEW, { yaw: pose.yaw, pitch: pose.pitch, roll: pose.roll - cam.roll });
      return (a * d - b * c) / (scale * scale);
    }
    /* Todas as letras de uma cena, já projetadas. ready é um instante da música: as palavras
       de antes dele aparecem prontas, como no primeiro quadro do vídeo. finale acende a última
       cena: age é o tempo desde que a voz acabou, e force vai de 0 a 1. */
    function letters(scene, time, sway, ready = -Infinity, finale = null) {
      const cam = eye(lay(scene), time, sway), out = [];
      const left = scene.gone === Infinity ? 0 : clamp((time - scene.gone + scene.exit) / scene.exit, 0, 1);
      const zoom = Math.exp(cam.zoom + scene.away * 0.45 * left * left), stay = 1 - smooth(left * 1.08);
      const slide = swap(scene, time);
      if (stay <= 0.003) return out;
      scene.words.forEach((word, w) => {
        const age = word.s <= ready ? 9 : (time - word.t) / scene.pace + EARLY;
        if (age <= 0 || word.s > part[1]) return;
        const pose = stand(scene, word, time, sway, cam);
        const n = word.form.letters.length, step = Math.min(0.03, 0.2 / n);
        const [mx, my] = spin((pose.x - cam.x) * zoom + scene.drift[0] * left * left, (pose.y - cam.y) * zoom + scene.drift[1] * left * left, -cam.roll);
        const lift = Model.lift(word, time);
        // O que passou da câmera, ou virou de costas, some aos poucos.
        const near = pose.near !== undefined ? pose.near : scene.dive ? 1 - smooth((word.size * zoom / (word.seen * shrink) - 1.25) / 1.1) : pose.face === undefined ? 1 : pose.face <= 0 ? 0 : smooth((facing(mx, my, pose, cam, zoom) - 0.02) / 0.96);
        word.form.letters.forEach((letter, i) => {
          const own = age - step * rank(word.name, i, n), show = smooth(own / SHOW);
          if (letter.char === ' ' || show * stay * near < 0.004) return;
          const q = arrive(own), add = word.come(q, word.side, scene.rows, i, word.form.side);
          const up = word.held ? Model.swell(word, clamp(word.form.side * letter.x / word.form.width + 0.5, 0, 1), time) : 0;
          const size = word.size * zoom * (add.scale ?? 1), turn = { yaw: pose.yaw + (add.yaw || 0), pitch: pose.pitch + (add.pitch || 0), roll: pose.roll + (add.roll || 0) - cam.roll };
          const off = Model.rotate({ x: letter.x * size * (add.wide || 1) + (add.x || 0) * word.size * zoom, y: ((add.y || 0) * (scene.rows ? 0.3 : 1) - 0.1 * up) * word.size * zoom }, turn);
          const wave = scene.wave ? scene.wave(pose.x + letter.x * word.size, sway) : null;
          turn.roll += (wave?.deg || 0) + (add.turn || 0);
          const at = { x: mx + off.x, y: my + off.y + slide + (wave ? wave.y * zoom : 0), z: pose.z * zoom + off.z };
          const p = Model.project(at, scene.turns ? { ...cam, roll: 0 } : cam, VIEW, turn);
          if (!(p.scale > 0.05 && p.scale < 3.2)) return;
          out.push({ w, i, sharp: word.sharp, char: letter.char, box: letter.box, p, grown: size / 100 * (1 + 0.08 * up), lean: word.lean, up,
            alpha: show * stay * near, glow: 0, near: near * smooth((p.scale - 0.05) / 0.1) * smooth((3.2 - p.scale) / 0.5),
            haze: (9 + 5 * (add.haze || 0)) * (1 - show) + 7 * (1 - stay) + 6 * (1 - near), shade: 0.4 * lift * stay * show * near, x: W / 2 + p.x, y: H / 2 + p.y });
        });
      });
      return finale && finale.force > 0 && finale.age >= 0 && scene === film.at(-1) && scene.flat.at(-1).s <= part[1] ? gather(scene, out, sway, finale) : out;
    }

    /* ── o desfecho ──
       A câmera para na última palavra, e o resto da frase pode ficar fora do quadro. Quando a
       voz acaba, cada letra sai de onde está e vai para o lugar dela na frase inteira, no meio
       da tela. Depois a luz passa. O que é de outro verso some, e a parte da frase que ficou
       numa cena anterior aparece já no lugar. */
    const drawn = seeded((film[0]?.seed ?? 0) ^ 0x2545f491);
    const end = { ...Object.fromEntries(Object.entries(ENDS).map(([part, names]) => [part, names[Math.floor(drawn() * names.length)]])), way: drawn() < 0.5 ? -1 : 1, ...ends };
    const GATHER = 3.8;           // segundos, com folga até o fim da música
    /* Quando ele começa, em segundos da música. from é a hora do desfecho das outras formas
       de ver e end, o fim. As letras só saem do lugar depois que a última palavra chegou, a
       não ser que a música pare antes disso. */
    function ending(from, end = Infinity) {
      const last = film.at(-1)?.flat.at(-1);
      if (!last) return from;
      const here = Math.max(last.s + (COME - EARLY + 0.2) * pace, Math.min(last.e, end - 2.2 * pace));
      return Math.max(from, Math.min(here, end - 0.05 * pace));
    }
    function closing(scene) {
      if (scene.closing) return scene.closing;
      const words = film.flatMap((one) => one.flat).filter((word) => word.last).map((word) => ({ text: word.text, gap: word.gap, s: word.s, form: shape(word.text) }));
      const wide = (row) => row.reduce((sum, word, i) => sum + word.form.width + (i < row.length - 1 ? (word.gap ? measure(' ').width / 100 + SPACE + 2 * TIGHT : TIGHT) : 0), 0);
      // As linhas mais parecidas entre si, com a letra no maior tamanho que cabe.
      const split = (most) => {
        const rows = [[]];
        for (const word of words) { if (rows.at(-1).length && wide([...rows.at(-1), word]) > most) rows.push([]); rows.at(-1).push(word); }
        return rows;
      };
      const whole = wide(words), STEP = 1.14;
      let best = null;
      const fewest = words.length > 1 && (end.pose === 'degraus' || (end.pose === 'lado' && words.length > 2)) ? 2 : 1;
      for (let n = fewest; n <= Math.min(8, words.length); n++) for (let more = 1; more < 1.6; more += 0.06) {
        const rows = split(whole / n * more + 1e-6);
        if (rows.length < fewest) continue;
        const size = Math.min(0.24 * least, 0.8 * W / Math.max(...rows.map(wide)), 0.6 * H / (rows.length * STEP)) * shrink;
        if (!best || size > best.size * 1.001) best = { rows, size };
      }
      if (!best) best = { rows: words.map((word) => [word]), size: Math.min(0.24 * least, 0.8 * W / Math.max(...words.map((word) => word.form.width)), 0.6 * H / (words.length * STEP)) * shrink };
      let { rows, size } = best, sizes = rows.map(() => size);
      if (end.pose === 'cheia') {
        // Todas as linhas com a mesma largura, cada uma no seu tamanho, se elas não ficarem desiguais demais.
        let most = 0;
        for (let n = 2; n <= Math.min(6, words.length); n++) for (let more = 1; more < 1.6; more += 0.06) {
          const some = split(whole / n * more + 1e-6), one = some.map((row) => 1 / wide(row)), sum = one.reduce((a, b) => a + b, 0);
          const across = Math.min(0.78 * W, 0.64 * H / (sum * STEP), 0.32 * least / Math.max(...one)) * shrink;
          if (some.length > 1 && Math.max(...one) < 2.3 * Math.min(...one) && across * Math.min(...one) > Math.max(most, 0.72 * best.size)) { most = across * Math.min(...one); rows = some; sizes = one.map((each) => each * across); }
        }
      }
      // Em degraus, cada linha começa mais adiante que a de cima.
      const lines = rows.length, widest = Math.max(...rows.map((row, n) => wide(row) * sizes[n]));
      let steps = rows.map((row, n) => (end.pose === 'degraus' ? 0.3 * widest * n / Math.max(1, lines - 1) : 0));
      const fit = Math.min(1, 0.8 * W * shrink / Math.max(...rows.map((row, n) => steps[n] + wide(row) * sizes[n])));
      [sizes, steps] = [sizes, steps].map((all) => all.map((one) => one * fit));
      const way = wayOf(words), full = Math.max(...rows.map((row, n) => steps[n] + wide(row) * sizes[n])), high = sizes.reduce((a, b) => a + b, 0) * STEP;
      let y = -high / 2;
      rows.forEach((row, n) => {
        const own = sizes[n], left = end.pose === 'lado' ? 0 : end.pose === 'degraus' ? steps[n] : (full - wide(row) * own) / 2;
        let x = -full / 2 + left;
        row.forEach((word, i) => {
          Object.assign(word, { x: way * (x + word.form.width / 2 * own), y: y + STEP * own / 2, size: own, line: n, from: x + full / 2 - left, across: wide(row) * own });
          x += (wide(row.slice(0, i + 2)) - wide(row.slice(0, i + 1)) - (row[i + 1]?.form.width || 0) + word.form.width) * own;
        });
        y += STEP * own;
      });
      let count = 0;
      for (const [n, word] of words.entries()) {
        word.first = count;
        word.n = n;
        count += word.form.letters.length;
        word.w = scene.words.findIndex((other) => other.s === word.s);
      }
      // O lugar de cada letra na frase, para a chegada e a luz.
      for (const word of words) word.spots = word.form.letters.map((letter, i) => {
        const x = clamp((word.x + letter.x * word.size) / (full / 2), -1, 1), y = clamp(2 * word.y / high, -1, 1), n = word.first + i;
        return { i: n, count, n: n / Math.max(1, count - 1), word: word.n, words: words.length, line: word.line, lines: rows.length, x, y, r: Math.min(1, Math.hypot(x, y * high / full)), along: clamp((word.from + (letter.x * word.form.side + word.form.width / 2) * word.size) / word.across, 0, 1), way: end.way };
      });
      scene.closing = { words };
      for (const { w, size: own } of words) if (w >= 0) scene.words[w].sharp = Math.max(scene.words[w].sharp, own);
      /* Com a cena parada, duas escolhas que valem até o fim: por que lado a palavra desvira, e
         se ela voa até o lugar novo. A que está atrás da câmera ou de costas não voa. */
      const still = letters(scene, scene.words.at(-1).t + 20, -scene.phase);
      for (const word of words) {
        const own = still.filter((l) => l.w === word.w);
        word.roll = own.length ? shapeOf(own[0]).roll : 0;
        word.flies = own.length === word.form.letters.filter(({ char }) => char !== ' ').length && own.every((l) => l.near > 0.6 && shapeOf(l).tall > 0);
      }
      return scene.closing;
    }
    // O giro, o tamanho e a inclinação que a letra tem na tela.
    function shapeOf({ p, grown, lean }) {
      const [a, b, c, d] = [p.a * grown, p.b * grown, (p.c + lean * p.a) * grown, (p.d + lean * p.b) * grown], wide = Math.hypot(a, b) || 1e-6;
      return { roll: Math.atan2(b, a) / RAD, wide, tall: (a * d - b * c) / wide, skew: (a * c + b * d) / wide };
    }
    // Os quatro cantos da letra na tela.
    const outline = (l) => [[0, 1], [2, 1], [2, 3], [0, 3]].map(([a, b]) => { const u = (l.box[a] + l.lean * l.box[b]) * l.grown, v = l.box[b] * l.grown; return [l.x + l.p.a * u + l.p.c * v, l.y + l.p.b * u + l.p.d * v]; });
    const mix = (a, b, p) => a + (b - a) * p;
    const around = (deg, to) => deg - 360 * Math.round((deg - to) / 360);
    // Quanto a reorganização demora. Quando não dá para acabar antes do fim, vai no tempo dela.
    const lasts = ({ room = Infinity }) => (room < 1.6 ? GATHER : clamp(0.8 * room, 1.3, GATHER));
    function gather(scene, out, sway, finale) {
      const { words } = closing(scene), take = lasts(finale), force = smooth(finale.force), come = ARRIVE[end.arrive];
      const late = (come.late ?? 0.13) * take, done = [], from = new Map();
      for (const l of out) {
        if (!scene.words[l.w].last) {
          const gone = smooth(finale.age / (0.45 * take)) * force;
          if (gone < 0.996) done.push({ ...l, alpha: l.alpha * (1 - gone), shade: l.shade * (1 - gone), haze: l.haze + 7 * gone });
        } else if (from.has(l.w)) from.get(l.w).push(l);
        else from.set(l.w, [l]);
      }
      // A frase pronta ainda flutua um pouco, inteira.
      const lean = { yaw: 3 * Math.sin(sway * 0.5), pitch: 1.4 * Math.sin(sway * 0.41 + 1), roll: 0 };
      for (const word of words) {
        const own = from.get(word.w) || [], { size } = word;
        // Uma palavra longe do quadro começa logo depois da borda, para não atravessar a tela correndo.
        let push = [0, 0];
        if (own.length) {
          const spots = own.flatMap(outline), edge = 0.12 * least, soft = 0.3 * least;
          // Quanto puxar, sem quina quando a palavra cruza esse limite.
          const ease = (over) => (over <= 0 ? 0 : over < soft ? over * over / (2 * soft) : over - soft / 2);
          push = [W, H].map((far, side) => {
            const all = spots.map((spot) => spot[side]), [low, high] = [Math.min(...all), Math.max(...all)];
            return ease(-edge - high) - ease(low - far - edge);
          });
        }
        // A palavra como um corpo só: onde está o meio dela, quanto gira e o tamanho.
        const shapes = own.map((l) => ({ ...shapeOf(l), x: l.x + push[0], y: l.y + push[1] })), mean = (get) => shapes.reduce((sum, one) => sum + get(one), 0) / shapes.length;
        const start = own.length && { x: mean((one) => one.x), y: mean((one) => one.y), roll: mean((one) => around(one.roll, word.roll)), wide: Math.exp(mean((one) => Math.log(one.wide))) };
        const mid = Model.project({ x: word.x, y: word.y, z: 0 }, lean, VIEW), goal = { x: W / 2 + mid.x, y: H / 2 + mid.y, roll: 0, wide: size / 100 };
        const many = word.form.letters.length, lag = Math.min(0.0037 * take, 0.5 * late / many), turns = (late - lag * (many - 1)) * come.order(word.spots[many >> 1]);
        word.form.letters.forEach((letter, i) => {
          if (letter.char === ' ') return;
          const spot = word.spots[i], l = own.find((one) => one.i === i);
          const wait = turns + lag * (come.back ? many - 1 - i : i), gone = smooth((finale.age - wait) / (take - late)), g = gone * force;
          const shine = LIGHTS[end.light](finale.age - 0.9 * take, spot);
          const p = Model.project({ x: word.x + letter.x * size, y: word.y - (shine ? 0.05 * shine.lift * size * force : 0), z: 0 }, lean, VIEW);
          const to = { ...shapeOf({ p, grown: size / 100, lean: 0 }), x: W / 2 + p.x, y: H / 2 + p.y };
          /* Sem um lugar de onde sair, a letra nasce onde vai ficar, quando as outras já estão
             chegando, e a que ainda se vê some. */
          let at = { ...to, wide: to.wide * 0.94, tall: to.tall * 0.94 }, shown = 0;
          if (l && word.flies) {
            at = { ...shapes[own.indexOf(l)] };
            at.roll = around(at.roll, word.roll);
            at.tall = Math.max(at.tall, 0.05 * at.wide);
            shown = l.alpha;
          } else if (l && g < 0.3) done.push({ ...l, alpha: l.alpha * (1 - smooth(g / 0.3)), shade: l.shade * (1 - smooth(g / 0.3)) });
          const [wide, tall] = [Math.exp(mix(Math.log(at.wide), Math.log(to.wide), g)), Math.exp(mix(Math.log(at.tall), Math.log(to.tall), g))];
          // O desvio do caminho, para quem voa. Se a música volta, a letra retorna em linha reta.
          const b = word.flies && come.bend ? Math.sin(Math.PI * gone) ** 2 * force : 0, bend = b ? come.bend(b, spot) : {};
          const skew = mix(at.skew, to.skew, g), roll = (mix(at.roll, to.roll, g) + (bend.turn || 0) + (bend.spin || 0)) * RAD, [c, s] = [Math.cos(roll), Math.sin(roll)];
          const full = word.flies ? shown + (1 - shown) * g : smooth((finale.age - 0.58 * take - 0.3 * wait) / (0.42 * take - 0.3 * late)) * force;
          if (full < 0.004) return;
          let [x, y] = [to.x - W / 2, to.y - H / 2];
          if (word.flies && l) {
            // O lugar da letra dentro da palavra, medido com ela em pé e no mesmo tamanho.
            const inside = (one, body) => spin((one.x - body.x) / body.wide, (one.y - body.y) / body.wide, -body.roll);
            const [from, there] = [inside(at, start), inside(to, goal)], body = Math.exp(mix(Math.log(start.wide), Math.log(goal.wide), g)) * (bend.scale ?? 1);
            const [u, v] = spin(mix(from[0], there[0], g) * body, mix(from[1], there[1], g) * body, mix(start.roll, goal.roll, g) + (bend.turn || 0));
            const [dx, dy] = [goal.x - start.x, goal.y - start.y], far = Math.hypot(dx, dy) + 0.2 * least, aside = (bend.side || 0) * Math.min(least, far) / far, pull = 1 - (bend.pull || 0);
            [x, y] = spin((mix(start.x, goal.x, g) - W / 2) * pull - dy * aside + u, (mix(start.y, goal.y, g) - H / 2) * pull + dx * aside + (bend.y || 0) * least + v, bend.spin || 0);
          }
          done.push({ w: word.flies ? word.w : -1 - word.first, i, sharp: l ? l.sharp : size, char: letter.char, box: letter.box, grown: tall * (bend.scale ?? 1), lean: 0, up: (l?.up || 0) * (1 - g),
            p: { scale: 1, a: c * wide / tall, b: s * wide / tall, c: (c * skew - s * tall) / tall, d: (s * skew + c * tall) / tall },
            alpha: full * (shine ? 1 - (1 - shine.alpha) * force : 1), glow: shine ? shine.glow * force : 0, haze: shown ? l.haze * (1 - g) : 0, shade: mix(shown ? l.shade : 0, 0.22 * full, g),
            x: W / 2 + x, y: H / 2 + y });
        });
      }
      return done;
    }

    /* ── o desenho ──
       fillText encaixa a letra em pixels inteiros, e ela treme ao andar. Aqui a letra vira uma
       imagem, no tamanho em que a palavra fica na tela, e a imagem anda por frações de pixel.
       O borrão, a sombra e o brilho são a mesma letra, já borrada. */
    const SOFT = [0, 0.8, 1.6, 2.8, 4.4, 6.6, 9.5, 13, 18, 24];
    const SHADE = 26, GLOW = [[28, 0.55], [90, 0.5]];
    const halo = HALOS[end.halo];
    const KEEP = 3e7;             // pixels guardados em imagens de letra
    const stamps = new Map();
    let kept = 0;
    /* half: a letra ainda pequena usa uma imagem com metade ou um quarto do tamanho. Encolher
       muito uma imagem grande custa caro sem placa de vídeo e deixa a borda serrilhada. */
    const fineness = (l, k) => 2 ** (Math.ceil(2 * Math.log2(clamp(l.sharp * k, 40, 900) / 100)) / 2);
    // blur pode ser um brilho inteiro, uma lista de [borrão, força] que vira uma imagem só.
    function stamp(l, k, blur = 0, color = '#fff', half = 1) {
      const fine = fineness(l, k) * half, layers = Array.isArray(blur) ? blur : [[blur, 1]];
      const least = layers[0][0], most = layers.at(-1)[0];
      const zoom = least ? Math.min(fine, Math.max(0.12, 7 / least)) : fine, key = `${l.char} ${zoom} ${layers} ${color}`;
      let made = stamps.get(key);
      if (made) { stamps.delete(key); stamps.set(key, made); return made; } // a mais usada fica por último
      const w = l.box[2] + 14 + most * 1.6, h = 80 + most * 1.6;
      const image = canvas(Math.ceil(2 * w * zoom), Math.ceil(2 * h * zoom)), x = image.getContext('2d');
      const far = most ? image.width * 2 : 0;
      x.setTransform(zoom, 0, 0, zoom, image.width / 2 - far, image.height / 2);
      x.font = font;
      x.textAlign = 'center';
      x.fillStyle = color;
      // Só a sombra cai dentro da imagem. Ela borra igual em qualquer navegador.
      for (const [wide, force] of layers) {
        if (wide) { x.shadowBlur = wide * zoom; x.shadowOffsetX = far; x.shadowColor = color; }
        x.globalAlpha = force;
        x.fillText(l.char, 0, 35);
      }
      made = { image, w: image.width / 2 / zoom, h: image.height / 2 / zoom, area: image.width * image.height };
      stamps.set(key, made);
      kept += made.area;
      for (const [old, { area }] of stamps) { if (kept <= KEEP || old === key) break; stamps.delete(old); kept -= area; }
      return made;
    }
    /* Sombra e brilho são largos e borrados: vão para um quadro menor, que depois cobre a tela
       de uma vez. Letra por letra, sem placa de vídeo, o desfecho travava. O tempo gasto é o da
       área das imagens borradas, então cada camada da luz é feita no menor quadro que o borrão
       dela aguenta. Elas se juntam antes de cobrir a tela, porque ampliar também custa. */
    const THIN = 4;
    const softs = new Map();
    function sheet(c, thin, name) {
      const w = Math.ceil(c.canvas.width / thin), h = Math.ceil(c.canvas.height / thin);
      let soft = softs.get(name);
      if (soft?.width !== w || soft.height !== h) softs.set(name, soft = canvas(w, h));
      return soft;
    }
    // A parte da tela que as letras alcançam com o borrão, em pixels, ou null.
    function reached(c, k, x, y, reach) {
      let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [l, blur, wide = 1, tall = 1] of reach) {
        const far = l.grown * Math.max(Math.hypot(l.p.a, l.p.b), Math.hypot(l.p.c, l.p.d)) * k, [u, v] = [(l.x + x) * k, (l.y + y) * k];
        const [w, h] = [l.box[2] + 14 + 1.6 * blur, 80 + 1.6 * blur], turned = Math.abs(l.p.b) + Math.abs(l.p.c) > 0.3;
        const [across, up] = turned ? [Math.hypot(w * wide, h * tall) * far, Math.hypot(w * wide, h * tall) * far] : [(w * wide + 0.3 * h) * far, (h * tall + 0.3 * w) * far];
        [left, top, right, bottom] = [Math.min(left, u - across), Math.min(top, v - up), Math.max(right, u + across), Math.max(bottom, v + up)];
      }
      [left, top, right, bottom] = [Math.max(0, left), Math.max(0, top), Math.min(c.canvas.width, right), Math.min(c.canvas.height, bottom)];
      return right > left && bottom > top ? [left, top, right, bottom] : null;
    }
    // Limpa a parte usada de um quadro thin vezes menor, desenha nele e copia para o de baixo, que é under vezes menor.
    function layer(c, thin, name, area, paint, to, under) {
      const soft = sheet(c, thin, name), s = soft.getContext('2d');
      const [left, top, right, bottom] = [Math.floor(area[0] / thin), Math.floor(area[1] / thin), Math.min(soft.width, Math.ceil(area[2] / thin)), Math.min(soft.height, Math.ceil(area[3] / thin))];
      s.setTransform(1, 0, 0, 1, 0, 0);
      s.clearRect(left, top, right - left, bottom - top);
      s.imageSmoothingQuality = 'low';
      paint(s, thin);
      const grow = thin / under;
      to.setTransform(1, 0, 0, 1, 0, 0);
      to.globalAlpha = 1;
      to.drawImage(soft, left, top, right - left, bottom - top, left * grow, top * grow, (right - left) * grow, (bottom - top) * grow);
    }
    function under(c, all, k, x, y, put) {
      const dark = all.filter((l) => l.shade > 0.002), sung = all.filter((l) => l.up), lit = all.filter((l) => l.glow);
      const area = reached(c, k, x, y, [...dark.map((l) => [l, SHADE + 10]), ...sung.map((l) => [l, 90]), ...lit.flatMap((l) => halo.map(({ blur, wide, tall }) => [l, blur, wide, tall]))]);
      if (!area) return;
      const size = lit.length ? Math.min(...film.at(-1).closing.words.map((word) => word.size)) : 0;
      const small = (blur) => clamp(Math.round(blur * size / 100 * k / 4), 2, 20), least = lit.length ? small(halo[0].blur) : THIN;
      const light = ({ blur, force, wide = 1, tall = 1, flash = false }, to, thin) => {
        for (const l of lit) put(l, force * l.alpha * (flash ? Math.max(0, (l.glow - 0.25) / 0.75) : l.glow), blur, '#fff', 0, to, k / thin, wide, tall);
      };
      layer(c, least, 'todas', area, (to) => {
        for (const l of dark) put(l, l.shade, SHADE, '#000', 13 * l.grown * l.p.scale, to, k / least);
        for (const l of sung) put(l, l.up * l.alpha, GLOW, '#fff', 0, to, k / least);
        if (!lit.length) return;
        for (const one of halo.slice(1)) layer(c, small(one.blur), one.blur, area, (tiny, thin) => light(one, tiny, thin), to, least);
        light(halo[0], to, least);
      }, c, 1);
    }
    // Entre dois borrões prontos, mistura os dois sem perder força. roof: acima do quadro, a letra some aos poucos.
    function draw(c, { time, sway, k = 1, x = 0, y = 0, ready, roof = false, finale = null }) {
      const now = time / pace;
      const put = (l, alpha, blur, color, dy = 0, to = c, zoom = k, across = 1, tall = 1) => {
        if (alpha <= 0.002) return;
        const seen = l.grown * l.p.scale * k / fineness(l, k);
        const { image, w, h } = stamp(l, k, blur, color, blur || seen > 0.5 ? 1 : seen > 0.25 ? 0.5 : 0.25);
        to.setTransform(zoom, 0, 0, zoom, zoom * x, zoom * y);
        to.transform(l.p.a, l.p.b, l.p.c, l.p.d, l.x, l.y + dy);
        to.transform(l.grown, 0, l.lean * l.grown, l.grown, 0, 0);
        to.globalAlpha = Math.min(1, alpha);
        to.drawImage(image, -w * across, -h * tall, w * 2 * across, h * 2 * tall);
      };
      c.save();
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = 'low';
      for (const scene of film) {
        if (now < scene.from) break;
        if (now >= scene.gone || !inPart(scene)) continue;
        const all = letters(scene, now, sway, ready, finale).filter((l) => l.x > -W * 0.4 && l.x < W * 1.4 && l.y > -H * 0.5 && l.y < H * 1.5);
        if (roof) for (const l of all) {
          const shown = smooth(1 + (l.y - 38 * l.grown * l.p.scale) / 60);
          l.alpha *= shown;
          l.shade *= shown;
        }
        under(c, all, k, x, y, put);
        for (const l of all) {
          let i = 0;
          while (i < SOFT.length - 2 && l.haze > SOFT[i + 1]) i++;
          const f = clamp((l.haze - SOFT[i]) / (SOFT[i + 1] - SOFT[i]), 0, 1), next = l.alpha * f;
          if (f < 1) put(l, l.alpha * (1 - f) / (1 - next), SOFT[i]);
          put(l, next, SOFT[i + 1]);
        }
      }
      c.restore();
    }
    /* Faz as imagens das letras da próxima cena antes de ela entrar, um pouco por quadro:
       ms é o tempo que pode gastar. */
    let warming = null;
    function warm(time, k, ms, clock) {
      const now = time / pace, scene = film.find((one) => one.from > now - 0.1);
      if (!scene || scene.from > now + 8) return;
      if (warming?.scene !== scene || warming.k !== k) warming = { scene, k, todo: null };
      const until = clock() + ms;
      if (!warming.todo) {
        lay(scene);
        const seen = new Map();
        const phrase = scene === film.at(-1) ? closing(scene).words : null;
        for (const word of [...scene.words, ...(phrase ? phrase.filter(({ w }) => w < 0) : [])]) for (const { char, box } of word.form.letters) if (char !== ' ') seen.set(`${char} ${word.sharp ?? word.size}`, { char, box, sharp: word.sharp ?? word.size });
        warming.todo = [...seen.values()].flatMap((l) => [...SOFT.map((blur) => [l, blur]), [l, SHADE, '#000'], ...(phrase ? halo.map(({ blur }) => [l, blur]) : [])]);
      }
      while (warming.todo.length && clock() < until) { const [l, blur, color] = warming.todo.pop(); stamp(l, k, blur, color); }
    }

    // Os contornos na tela, para os testes. time em segundos da música.
    const quads = (time, sway = time / pace) => film.flatMap((scene, id) => (time / pace < scene.from || time / pace >= scene.gone || !inPart(scene) ? [] : letters(scene, time / pace, sway).map((l) => ({ id, w: l.w, i: l.i, alpha: l.alpha, x: l.x, y: l.y, tall: l.grown * l.p.scale * 100, q: outline(l) }))));
    const seen = (time, sway = time / pace, finale = null) => film.flatMap((scene) => (time / pace < scene.from || time / pace >= scene.gone ? [] : letters(scene, time / pace, sway, -Infinity, finale)));
    return { draw, warm, tune, limit, ending, end, film, quads, letters: seen, lay, width: W, height: H, size: scale, list, rate,
      // Muito mais lenta ou mais rápida, a letra pede outra divisão em cenas.
      fits: (next) => Math.abs(Math.log(next / rate)) < 0.2 };
  }

  return { cast, create, sharpness, ENDS, OTHERS, BLOCK, NAMES };
});
