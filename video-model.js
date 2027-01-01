/* Vídeo da letra: o corte, o movimento de cada letra e o arquivo MP4. Só contas, sem tela. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VideoModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  /* ── corte ──
     Início e fim ficam em segundos da música original. Os limites valem no tempo do
     vídeo: em 50% de velocidade, 15 s de música viram 30 s. */
  const CLIP_MIN = 3;
  const CLIP_MAX = 90;
  const CLIP_FIRST = 30;
  const span = (clip, rate) => (clip.end - clip.start) / rate;

  function fitClip(start, end, duration, rate = 1) {
    const least = Math.min(CLIP_MIN * rate, duration);
    const length = clamp(end - start, least, Math.min(CLIP_MAX * rate, duration));
    const from = clamp(start, 0, duration - length);
    return { start: from, end: from + length };
  }
  // Arrastar uma ponta deixa a outra parada até o limite; depois dele, leva a outra junto.
  function dragClip(clip, edge, to, duration, rate = 1) {
    if (edge === 'move') return fitClip(to, to + clip.end - clip.start, duration, rate);
    const least = Math.min(CLIP_MIN * rate, duration), most = CLIP_MAX * rate;
    if (edge === 'start') {
      const start = clamp(to, 0, duration - least);
      return { start, end: clamp(clip.end, start + least, Math.min(duration, start + most)) };
    }
    const end = clamp(to, least, duration);
    return { start: clamp(clip.start, Math.max(0, end - most), end - least), end };
  }
  /* O tempo de linha mais perto, para o corte não pegar meia frase. */
  function snap(time, marks, reach) {
    let best = time, gap = reach;
    for (const mark of marks) {
      const d = Math.abs(mark - time);
      if (d <= gap) { best = mark; gap = d; }
    }
    return best;
  }
  /* Começa na linha que está tocando, ou na próxima se ninguém canta, e termina no fim
     de uma linha. */
  function firstClip(time, marks, duration, rate = 1, seconds = CLIP_FIRST) {
    const start = marks.filter((mark) => mark <= time + 0.05).pop() ?? marks[0] ?? 0;
    const goal = start + seconds * rate;
    return fitClip(start, goal >= duration ? duration : snap(goal, marks, 5 * rate), duration, rate);
  }

  /* Marca uma ponta no instante t, dentro ou fora do trecho. Um começo depois do fim, ou um
     fim antes do começo, leva o trecho inteiro. Um fim perto demais não mexe no começo. */
  function markClip(clip, edge, t, duration, rate = 1) {
    if (edge === 'start') return dragClip(clip, t < clip.end ? 'start' : 'move', t, duration, rate);
    if (t <= clip.start) return dragClip(clip, 'move', t - (clip.end - clip.start), duration, rate);
    return dragClip(clip, 'end', Math.max(t, clip.start + CLIP_MIN * rate), duration, rate);
  }

  /* A linha da letra em que uma ponta do corte cai. lines tem at e end, já no tempo do
     corte. No fim vale a última linha que ainda aparece. whole diz se ela entra
     inteira e past, se a voz dela já terminou quando o corte começa. */
  const LINE_SEEN = 0.4;
  function edgeLine(lines, edge, time, rate = 1) {
    const limit = edge === 'start' ? time + 0.05 * rate : time - LINE_SEEN * rate;
    let i = lines.length - 1;
    while (i >= 0 && lines[i].at > limit) i--;
    if (i < 0) return null;
    const spare = 0.2 * rate;
    return edge === 'start' ? { i, whole: time <= lines[i].at + spare, past: time >= lines[i].end } : { i, whole: time >= lines[i].end - spare, past: false };
  }

  /* ── janela do corte ──
     O pedaço da música que a barra ampliada mostra: o trecho e uma folga de cada lado. */
  const VIEW_MIN = 3;
  function placeView(from, length, duration, rate = 1) {
    const size = clamp(length, Math.min(VIEW_MIN * rate, duration), duration);
    const at = clamp(from, 0, duration - size);
    return { from: at, to: at + size };
  }
  function viewClip(clip, duration, rate = 1) {
    const length = clip.end - clip.start, room = Math.max(1.5 * rate, length * 0.14);
    return placeView(clip.start - room, length + 2 * room, duration, rate);
  }
  // Aproxima (by menor que 1) ou afasta. O instante at fica no mesmo lugar da barra.
  function zoomView(view, by, at, duration, rate = 1) {
    const length = view.to - view.from;
    const size = clamp(length * by, Math.min(VIEW_MIN * rate, duration), duration);
    return placeView(at - (at - view.from) / length * size, size, duration, rate);
  }
  // Se as duas pontas aparecem com folga e o trecho não ficou pequeno demais.
  function viewHolds(view, clip, duration) {
    const length = view.to - view.from, room = length * 0.03;
    return (clip.start - view.from >= room || view.from <= 0) && (view.to - clip.end >= room || view.to >= duration)
      && clip.start >= view.from && clip.end <= view.to && clip.end - clip.start >= length * 0.45;
  }

  /* ── onda ──
     Cada nível junta os picos do anterior de dois em dois. As barras ficam presas ao
     tempo da música, então a onda anda sem tremer. Ao afastar, as barras ímpares somem
     aos poucos dentro das vizinhas, e o nível troca quando elas já não aparecem. */
  const BAR_GAP = 3;
  function peakLevels({ min, max, n, gain = 1 }) {
    let level = new Float32Array(n);
    for (let i = 0; i < n; i++) level[i] = Math.min(1, Math.max(Math.abs(min[i]), Math.abs(max[i])) * gain);
    const levels = [level];
    while (level.length > 1) {
      const next = new Float32Array(Math.ceil(level.length / 2));
      for (let i = 0; i < next.length; i++) next[i] = Math.max(level[2 * i], level[2 * i + 1] || 0);
      levels.push(level = next);
    }
    return levels;
  }
  /* step é a duração de um pico em segundos; width, a largura da barra. fine(de, até) lê o
     áudio quando a ampliação passa do detalhe dos picos. */
  function waveBars({ levels, step, view, width, fine }) {
    const scale = width / (view.to - view.from);
    const level = Math.min(levels.length - 1, Math.ceil(Math.log2(BAR_GAP / (step * scale))));
    const size = step * 2 ** level, gap = size * scale;
    const read = level >= 0 ? (i) => levels[level][i] || 0 : (i) => fine(i * size, (i + 1) * size);
    const p = clamp((gap - BAR_GAP) / 1.5, 0, 1), own = p * p * (3 - 2 * p);
    const bars = [];
    for (let i = Math.max(0, Math.floor(view.from / size)); i * size < view.to; i++) {
      const x = (i * size - view.from) * scale, h = read(i);
      if (i % 2 === 0) bars.push({ x, h: own < 1 ? h + (Math.max(h, read(i + 1)) - h) * (1 - own) : h, alpha: 1 });
      else if (own > 0) bars.push({ x, h, alpha: own });
    }
    return bars;
  }

  // Quanto falta para o vídeo ficar pronto, em segundos redondos. No começo ainda não dá para saber.
  function timeLeft(elapsed, done) {
    if (done < 0.04 || elapsed < 1) return null;
    const left = elapsed * (1 - done) / done;
    return left > 10 ? Math.ceil(left / 5) * 5 : Math.max(1, Math.ceil(left));
  }

  /* ── letras ── */
  function bezier(x1, y1, x2, y2) {
    const at = (a, b, t) => ((1 - 3 * b + 3 * a) * t + 3 * b - 6 * a) * t * t + 3 * a * t;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let lo = 0, hi = 1;
      for (let i = 0; i < 22; i++) {
        const mid = (lo + hi) / 2;
        if (at(x1, x2, mid) < x) lo = mid; else hi = mid;
      }
      return at(y1, y2, (lo + hi) / 2);
    };
  }
  // As curvas --ease-out, --ease-emph e --ease-sway de styles.css.
  const easeOut = bezier(0.16, 0.84, 0.28, 1);
  const easeEmph = bezier(0.2, 0.9, 0.24, 1);
  const easeSway = bezier(0.45, 0.05, 0.55, 0.95);

  // Sorteio com semente: a prévia e o arquivo mostram o mesmo movimento.
  function seeded(seed) {
    let a = (seed + 1) * 0x9E3779B9 | 0;
    return () => {
      a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  /* A entrada de Motion.status em números, com os mesmos valores de motion.js: quando
     cada letra chega e de onde vem. */
  const FORCE = 4;
  function glyphPlan(glyphs, { speed = 26, fit = 0, stretch = 1, seed = 0 } = {}) {
    const random = seeded(seed);
    const rand = (lo, hi) => lo + random() * (hi - lo);
    const waits = glyphs.map((c) => Math.max(6, speed * rand(0.84, 1.18) * (c === ' ' ? 1.55 : /[.,;:!?]/.test(c) ? 1.85 : 1) + rand(-11, 11)));
    const whole = waits.reduce((a, b) => a + b, 0);
    const squeeze = fit > 0 && whole > fit ? fit / whole : 1;
    let at = 0;
    return glyphs.map((c, i) => {
      const plan = {
        at, dur: rand(150, 235) * stretch,
        dx: rand(-1.6, 1.6) * FORCE, dy: rand(1.2, 3.4) * FORCE, rot: rand(-1.1, 1.1) * FORCE,
        scale: 1 - rand(0.012, 0.038) * FORCE, blur: rand(0.5, 1.3) * FORCE,
      };
      at += waits[i] * squeeze;
      return plan;
    });
  }
  /* Uma letra num instante. age conta da entrada da linha; gone, da saída (negativo: ainda não). */
  function glyphPose(plan, age, gone, out) {
    const e = (age - plan.at) / plan.dur;
    const show = easeOut(e), settle = 1 - easeEmph(e);
    const pose = { alpha: show, dx: plan.dx * settle, dy: plan.dy * settle, rot: plan.rot * settle, scale: 1 - (1 - plan.scale) * settle, blur: plan.blur * (1 - show) };
    const g = out ? (gone - out.at) / out.dur : 0;
    if (g <= 0) return pose;
    const fade = easeOut(g), move = easeEmph(g);
    pose.alpha *= 1 - fade;
    pose.dy += plan.dy * -0.55 * move;
    pose.scale -= (1 - plan.scale) * move;
    pose.blur = Math.max(pose.blur, plan.blur * 0.9 * fade);
    return pose;
  }

  /* Quebra em linhas de larguras parecidas, com o menor número delas que cabe. */
  /* Dois canais, com os pesos que o navegador usa ao tocar. Ordem do 5.1: esquerda, direita,
     centro, graves, laterais; o canal de graves fica de fora. */
  function stereo(chans) {
    if (chans.length < 3) return [chans[0], chans[1] || chans[0]];
    const side = Math.SQRT1_2;
    return [0, 1].map((ch) => {
      const parts = chans.length === 4 ? [[chans[ch], 0.5], [chans[ch + 2], 0.5]]
        : [[chans[ch], 1], [chans[2], side], ...(chans[ch + 4] ? [[chans[ch + 4], side]] : [])];
      const out = new Float32Array(chans[0].length);
      for (const [data, gain] of parts) for (let i = 0; i < out.length; i++) out[i] += data[i] * gain;
      return out;
    });
  }

  function wrap(widths, gap, max) {
    const fill = (limit) => {
      const lines = [];
      let line = null;
      widths.forEach((w, i) => {
        if (line && line.width + gap + w <= limit) { line.items.push(i); line.width += gap + w; }
        else lines.push(line = { items: [i], width: w });
      });
      return lines;
    };
    const count = fill(max).length;
    let lo = Math.max(0, ...widths), hi = Math.max(max, lo);
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (fill(mid).length <= count) hi = mid; else lo = mid;
    }
    return fill(hi);
  }

  /* ── MP4 ──
     Um trilho H.264 e um AAC, com o índice antes dos dados para o arquivo abrir
     enquanto ainda chega. As amostras já vêm em ordem: { data, key }. */
  const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const u8 = (...v) => Uint8Array.from(v);
  const u16 = (...v) => u8(...v.flatMap((n) => [n >>> 8 & 255, n & 255]));
  const u32 = (...v) => u8(...v.flatMap((n) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255]));
  const size = (parts) => parts.reduce((n, part) => n + part.length, 0);
  function join(parts) {
    const out = new Uint8Array(size(parts));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  }
  const box = (name, ...parts) => join([u32(8 + size(parts)), text(name), ...parts]);
  const table = (values) => {
    const out = new Uint8Array(values.length * 4);
    const view = new DataView(out.buffer);
    values.forEach((v, i) => view.setUint32(i * 4, v));
    return out;
  };
  const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const TICK = 1000;

  function trackBox(id, track, chunks, offsets, seconds) {
    const { samples, timescale, step } = track;
    const video = Boolean(track.width);
    const length = Math.round(seconds * TICK);
    const runs = [];
    chunks.forEach((chunk, i) => { if (!i || chunks[i - 1].count !== chunk.count) runs.push(i + 1, chunk.count, 1); });
    const entry = video
      ? box('avc1', u32(0), u16(0, 1), new Uint8Array(16), u16(track.width, track.height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(0x18, 0xFFFF),
        box('avcC', track.config), track.color ? box('colr', text('nclx'), u16(...track.color), u8(track.fullRange ? 128 : 0)) : new Uint8Array(0))
      : box('mp4a', u32(0), u16(0, 1), u32(0, 0), u16(track.channels, 16, 0, 0), u32(timescale * 65536), box('esds', u32(0),
        u8(3, 23 + track.config.length, 0, id, 0, 4, 15 + track.config.length, 0x40, 0x15, 0, 0, 0), u32(track.bitrate, track.bitrate),
        u8(5, track.config.length), track.config, u8(6, 1, 2)));
    const keys = samples.flatMap((sample, i) => (sample.key ? [i + 1] : []));
    return box('trak',
      box('tkhd', u32(3, 0, 0, id, 0, length, 0, 0), u16(0, 0, video ? 0 : 0x100, 0), MATRIX, u32((track.width || 0) * 65536, (track.height || 0) * 65536)),
      box('edts', box('elst', u32(0, 1, length, track.skip || 0), u16(1, 0))),
      box('mdia',
        box('mdhd', u32(0, 0, 0, timescale, samples.length * step), u16(0x55C4, 0)),
        box('hdlr', u32(0, 0), text(video ? 'vide' : 'soun'), u32(0, 0, 0), text(video ? 'Video\0' : 'Audio\0')),
        box('minf',
          video ? box('vmhd', u32(1, 0, 0)) : box('smhd', u32(0, 0)),
          box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl',
            box('stsd', u32(0, 1), entry),
            box('stts', u32(0, 1, samples.length, step)),
            video ? box('stss', u32(0, keys.length), table(keys)) : new Uint8Array(0),
            box('stsc', u32(0, runs.length / 3), table(runs)),
            box('stsz', u32(0, 0, samples.length), table(samples.map((sample) => sample.data.length))),
            box('stco', u32(0, offsets.length), table(offsets))))));
  }
  /* Devolve pedaços prontos para um Blob, sem copiar o vídeo de novo.
     video: { width, height, timescale, step, config, color, samples }
     audio: { channels, timescale, step, skip, bitrate, config, samples }
     Sem video, o arquivo é um M4A. */
  function mp4({ video, audio, seconds }) {
    const tracks = video ? [video, audio] : [audio];
    const plan = tracks.map((track) => {
      const each = Math.max(1, Math.round(track.timescale / track.step / 2)); // meio segundo por bloco
      const chunks = [];
      for (let i = 0; i < track.samples.length; i += each) {
        const part = track.samples.slice(i, i + each);
        chunks.push({ count: part.length, samples: part, bytes: size(part.map((sample) => sample.data)) });
      }
      return chunks;
    });
    const order = [];
    for (let i = 0; i < Math.max(...plan.map((chunks) => chunks.length)); i++) plan.forEach((chunks) => { if (chunks[i]) order.push(chunks[i]); });
    const head = video ? box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41')) : box('ftyp', text('M4A '), u32(512), text('M4A isommp42'));
    const index = (base) => {
      let at = base;
      for (const chunk of order) { chunk.at = at; at += chunk.bytes; }
      return box('moov',
        box('mvhd', u32(0, 0, 0, TICK, Math.round(seconds * TICK), 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, new Uint8Array(24), u32(3)),
        ...tracks.map((track, i) => trackBox(i + 1, track, plan[i], plan[i].map((chunk) => chunk.at), seconds)));
    };
    const start = head.length + index(0).length + 8;
    const bytes = order.reduce((n, chunk) => n + chunk.bytes, 0);
    return [head, index(start), u32(bytes + 8), text('mdat'), ...order.flatMap((chunk) => chunk.samples.map((sample) => sample.data))];
  }

  return { CLIP_MIN, CLIP_MAX, CLIP_FIRST, FORCE, span, fitClip, dragClip, snap, firstClip, markClip, LINE_SEEN, edgeLine, VIEW_MIN, viewClip, placeView, zoomView, viewHolds, peakLevels, waveBars, timeLeft, easeOut, easeEmph, easeSway, glyphPlan, glyphPose, wrap, stereo, mp4 };
});
