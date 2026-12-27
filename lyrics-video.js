/* ═════════════════════════════════════════════════════════
   VARISPEED — vídeo da letra
   Escolhe um trecho da música e gera um MP4 vertical com o som, a capa e a letra.
   A prévia e o arquivo saem da mesma cena, que só depende do tempo: o quadro de um
   instante é sempre igual. O navegador codifica (WebCodecs) e video-model.js monta o
   arquivo, então nada sai deste computador.
   ═════════════════════════════════════════════════════════ */
window.LyricsVideo = (() => {
  'use strict';

  const V = window.VideoModel;
  const Model = window.LyricsModel;
  const Orbit = window.LyricsOrbit;
  const $ = (id) => document.getElementById(id);
  const WIDTH = 1080, HEIGHT = 1920, FPS = 30;
  const RATE = 48000;
  const FRAME = 1024;           // amostras por pacote de AAC
  const { LEAD } = window.LyricsModel; // o mesmo adiantamento da tela da letra
  const AWAY = WIDTH * 4;       // longe do quadro
  const SIDE = 96;              // margem do texto
  const TAIL = 0.4;             // uma linha que só apareceria no fim não entra
  const EARLY = 0.15;           // o corte cai um pouco antes da linha, para não comer a primeira sílaba
  const LENGTHS = [15, 30, 60, 90];
  const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
  const DIM = 0.42;             // a parte da frase que ainda não foi cantada, como na tela
  const BANDS = 12;             // fatias de uma letra borrada com a luz passando
  const SIZE = 138;             // tamanho da letra numa linha curta
  const TURNING = 780;          // largura da letra quando cada linha vira: a ponta de perto cresce
  const MIDDLE = 1010;          // altura em que a letra fica
  const STILL = { yaw: 0, pitch: 0 };      // sem profundidade, a câmera fica reta
  const HERE = { x: 0, y: 0, z: 0 };       // e a palavra, no lugar dela
  const EDGE = 0.6;             // borda da luz, em tamanhos de letra
  const FONT = () => getComputedStyle(document.documentElement).getPropertyValue('--font-display');

  /* ── cena ──
     Desenha num quadro de 1080 × 1920; o tamanho do canvas só muda a escala. */
  function createScene({ canvas, art, cover, title, artist, list, offset, track }) {
    const c = canvas.getContext('2d', { alpha: false });
    const back = document.createElement('canvas');
    back.width = 108;
    back.height = 192;
    const paper = art(back);
    paper.set(cover, 1);
    const family = FONT();
    const rows = new Map();
    let k = 1;

    // Mede e quebra uma linha da letra. As letras têm lugar fixo; só a pose muda.
    function lay(text, size, deep, width) {
      const { groups, tight } = Model.linePieces(text);
      const rtl = RTL.test(text);
      const track = -0.02 * size;
      c.font = `700 ${size}px ${family}`;
      const words = groups.map((group) => {
        let x = 0;
        const glyphs = group.map((char) => {
          const w = char === ' ' && !tight ? 0 : c.measureText(char).width + track;
          x += w;
          return { char, x: x - w, w };
        });
        return { glyphs, width: x };
      });
      const gap = tight ? 0 : size * (deep ? 0.34 : 0.26);
      const lines = V.wrap(words.map((word) => word.width), gap, width);
      const step = size * (width < WIDTH - SIDE * 2 ? 1.24 : 1.16);
      const glyphs = [];
      const places = [];            // o centro de cada palavra, na ordem do texto
      lines.forEach((line, n) => {
        let x = (rtl ? 1 : -1) * line.width / 2;
        for (const i of line.items) {
          const left = rtl ? x - words[i].width : x;
          const y = (n + 0.5) * step;
          const place = { text: groups[i].join('').trim(), x: left + words[i].width / 2, y, size, width: words[i].width, first: glyphs.length, front: Model.reach(size, words[i].width, SIZE) };
          places.push(place);
          for (const glyph of words[i].glyphs) glyphs.push({ char: glyph.char, x: left + glyph.x + glyph.w / 2, y, w: glyph.w, place });
          x += (rtl ? -1 : 1) * (words[i].width + gap);
        }
      });
      return { size, rtl, groups, glyphs, places, height: lines.length * step, width: Math.max(...lines.map((line) => line.width)) };
    }
    function row(i, rate, deep, turn) {
      const key = `${i} ${rate} ${deep} ${turn?.own}`;
      if (rows.has(key)) return rows.get(key);
      const { enter, stretch, exit, arrive } = Model.lineTiming(list, i, rate, deep);
      const texts = list[i].text.split('\n');
      let base = SIZE * Model.lineFit(list[i].text);
      let blocks;
      // Uma palavra comprida ou um verso enorme encolhe até caber.
      for (let n = 0; n < 12; n++, base *= 0.9) {
        blocks = texts.map((text, j) => lay(text, j ? base * 0.62 : base, deep, turn ? TURNING : WIDTH - SIDE * 2));
        const tall = blocks.reduce((sum, block) => sum + block.height, 0);
        if (tall <= 980 && blocks.every((block) => block.width <= WIDTH - SIDE * 2)) break;
      }
      let y = 0;
      let start = 0;
      blocks.forEach((block, j) => {
        // A luz atravessa a palavra: cada letra sabe a distância dela até o começo.
        if (list[i].words) {
          for (const { t, end, held, glyphs } of Model.wordGlyphs(block.groups, list[i].words, start)) {
            const word = { t, end, held, width: 0 };
            for (const n of glyphs) { Object.assign(block.glyphs[n], { word, at: word.width }); word.width += block.glyphs[n].w; }
          }
          // E cada palavra sabe quando vem para a frente.
          Model.groupTimes(block.groups, list[i].words, start).forEach((voice, n) => Object.assign(block.places[n], { voice, timed: Boolean(voice) }));
        }
        start += texts[j].length + 1;
        if (j) y += block.size * 0.3;
        for (const spot of [...block.glyphs, ...block.places]) spot.y += y;
        y += block.height;
        block.plan = V.glyphPlan(block.glyphs.map((glyph) => glyph.char), { fit: enter, stretch, seed: i * 7 + j });
        block.outs = block.glyphs.map((_, n) => ({ at: n * exit * 0.35 / block.glyphs.length, dur: Math.max(1, exit * 0.6) }));
      });
      // Daqui em diante, x e y contam do centro da letra, onde a câmera aponta.
      for (const block of blocks) for (const spot of [...block.glyphs, ...block.places]) spot.y -= y / 2;
      const lines = turn ? Model.splitRows(blocks.flatMap((block) => block.places), i, SIZE, WIDTH / 2 - 24, turn.own) : [];
      const made = { blocks, lines, arrive, exit };
      rows.set(key, made);
      return made;
    }

    // O desfecho da tela: a onda sobe uma vez e depois só a luz passa.
    function finale(age, i, count) {
      if (age < 0) return null;
      const from = age - i * Math.min(70, 2400 / count) / 1000;
      const p = from < 0 ? 0 : (from / 6) % 1;
      const light = p < 0.17 ? V.easeSway(p / 0.17) : p < 0.52 ? 1 - V.easeSway((p - 0.17) / 0.35) : 0;
      const q = from / 3.2;
      const lift = q <= 0 || q >= 1 ? 0 : q < 0.4 ? V.easeSway(q / 0.4) : 1 - V.easeSway((q - 0.4) / 0.6);
      const dim = V.easeSway(age / 2);
      return { alpha: 1 - 0.16 * dim * (1 - light), glow: 0.25 * dim + (1 - 0.25 * dim) * light, lift };
    }

    // A tinta de uma letra: branca, apagada ou no meio da luz que passa.
    function ink(glyph, size, time) {
      if (!glyph.word) return { fill: '#fff', at: () => 1 };
      const edge = EDGE * size;
      const head = Model.sung(glyph.word, time) * (glyph.word.width + edge) - glyph.at;
      if (head <= 0) return { fill: `rgb(255 255 255 / ${DIM})`, at: () => DIM };
      if (head >= glyph.w + edge) return { fill: '#fff', at: () => 1 };
      const side = RTL.test(glyph.char) ? -1 : 1;
      const x = side * (head - glyph.w / 2);
      const fill = c.createLinearGradient(x - side * edge, 0, x, 0);
      fill.addColorStop(0, '#fff');
      fill.addColorStop(1, `rgb(255 255 255 / ${DIM})`);
      return { fill, passing: true, at: (dx) => DIM + (1 - DIM) * Math.min(1, Math.max(0, side * (x - dx) / edge)) };
    }

    const VIEW = Model.DEPTH.view * SIZE;
    // Leva o desenho para um ponto do espaço, deformado como a câmera vê. dx só desloca.
    function into(at, lean, turn, dx = 0) {
      const p = Model.project(at, lean, VIEW, turn);
      c.transform(p.a, p.b, p.c, p.d, WIDTH / 2 + p.x + dx, MIDDLE + p.y);
      return p.scale;
    }
    // A sombra fica atrás das palavras: todas entram antes da primeira letra.
    function drawShades(block, lean) {
      c.shadowOffsetX = AWAY * k;
      for (const { text, x, y, pose, row: line } of block.places) {
        const { shade } = pose;
        if (shade.alpha < 0.004) continue;
        c.save();
        c.letterSpacing = `${-0.02 * block.size}px`;
        c.shadowColor = `rgb(0 0 0 / ${0.9 * shade.alpha})`;
        const off = { x: 0, y: shade.y * block.size, z: shade.z }, to = line ? Model.rotate(off, line.turn) : off;
        const scale = into({ x: x + pose.x + to.x, y: y + pose.y + to.y, z: pose.z + to.z }, lean, line?.turn, -AWAY);
        c.shadowBlur = 0.2 * block.size * scale * k;
        c.fillText(text, 0, 0);
        c.restore();
      }
      c.shadowOffsetX = 0;
    }

    function drawRow(i, seconds, time, age, gone, end, { rate, deep, turn }, lean) {
      const { blocks, lines, arrive, exit } = row(i, rate, deep, turn);
      for (const line of lines) line.turn = Model.rowTurn(line, seconds, Math.min(turn.force, line.limit), turn.own);
      const out = gone > 0 ? Model.leaving(gone, exit) : { push: 0, dim: 0 };
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      blocks.forEach((block, j) => {
        c.font = `700 ${block.size}px ${family}`;
        c.direction = block.rtl ? 'rtl' : 'ltr';
        for (const place of block.places) {
          place.pose = !deep ? HERE : Model.place(place, { up: place.timed ? Model.lift(place.voice, time) : 0, ...Model.entering(age, block.plan[place.first].at, arrive), ...out }, SIZE, lean, place.row?.turn);
        }
        if (deep) drawShades(block, lean);
        block.glyphs.forEach((glyph, n) => {
          if (glyph.char === ' ') return;
          const pose = V.glyphPose(block.plan[n], age, gone, block.outs[n]);
          if (pose.alpha <= 0.002) return;
          const shine = finale(end, n, block.glyphs.length);
          const alpha = pose.alpha * (j ? 0.74 : 1);
          const { pose: word, row: line } = glyph.place;
          // Na palavra prolongada, a letra sobe, cresce e brilha como na tela.
          const up = glyph.word?.held ? Model.swell(glyph.word, glyph.at / (glyph.word.width + EDGE * block.size), time) : 0;
          let spot = { x: glyph.x + pose.dx + word.x, y: glyph.y + pose.dy + word.y - ((shine ? shine.lift * 0.05 : 0) + up * 0.07) * block.size, z: word.z };
          // A letra vira junto com a linha, em volta do centro da palavra.
          if (line) {
            const middle = { x: glyph.place.x + word.x, y: glyph.place.y + word.y };
            const to = Model.rotate({ x: spot.x - middle.x, y: spot.y - middle.y }, line.turn);
            spot = { x: middle.x + to.x, y: middle.y + to.y, z: word.z + to.z };
          }
          const seen = Model.project(spot, lean, VIEW, line?.turn);
          const x = WIDTH / 2 + seen.x, y = MIDDLE + seen.y;
          const put = (dx) => {
            c.save();
            into(spot, lean, line?.turn, dx);
            if (pose.rot) c.rotate(pose.rot * Math.PI / 180);
            const grown = pose.scale * (1 + 0.07 * up);
            if (grown !== 1) {
              // Cresce a partir do pé da letra, como no CSS.
              const foot = up ? 0.33 * block.size : 0;
              c.translate(0, foot);
              c.scale(grown, grown);
              c.translate(0, -foot);
            }
            c.fillText(glyph.char, 0, 0);
            c.restore();
          };
          /* Borrão e brilho são a sombra de uma letra que fica fora do quadro. O filtro
             do canvas dá o mesmo resultado, mas redesenha o quadro inteiro a cada letra. */
          const shade = (blur, force) => {
            c.shadowBlur = blur * seen.scale * k;
            c.shadowColor = `rgb(255 255 255 / ${force})`;
            put(-AWAY);
          };
          c.shadowOffsetX = AWAY * k;
          if (shine?.glow > 0.004) for (const [blur, force] of [[0.12, 0.7], [0.42, 0.7], [1, 0.5]]) shade(blur * block.size, force * shine.glow * alpha);
          if (up > 0.004) for (const [blur, force] of [[0.14, 0.55], [0.45, 0.5]]) shade(blur * block.size, force * up * alpha);
          const solid = alpha * (shine ? shine.alpha : 1);
          const { fill, passing, at } = ink(glyph, block.size, time);
          if (pose.blur > 0.12 && passing) {
            // A sombra tem uma cor só: em fatias, ela segue a luz que passa pela letra.
            const side = (glyph.w / 2 + pose.blur * 4) * seen.scale;
            const step = side * 2 / BANDS;
            for (let b = 0; b < BANDS; b++) {
              const [from, to] = [b, b + 1].map((n) => Math.round((x - side + n * step) * k) / k);
              c.save();
              c.beginPath();
              c.rect(from, y - block.size * 2, to - from, block.size * 4);
              c.clip();
              shade(pose.blur * 2, solid * at(((from + to) / 2 - x) / seen.scale));
              c.restore();
            }
          } else if (pose.blur > 0.12) shade(pose.blur * 2, solid * at(0));
          c.shadowColor = 'transparent';
          if (pose.blur > 0.12) return;
          c.globalAlpha = solid;
          c.fillStyle = fill;
          put(0);
          c.fillStyle = '#fff';
          c.globalAlpha = 1;
        });
      });
    }
    function drawGap(item, now, age, left, seconds, lean) {
      c.save();
      into({ x: 0, y: 0, z: 0 }, lean);
      const sound = track?.at(now - offset);
      if (sound) Orbit.draw(c, 0, 0, 124, sound, Orbit.presence(age, left));
      const fill = Model.gapFill(item, now);
      const show = V.easeOut(age / 0.6) * (1 - V.easeOut(1 - left / 0.26));
      const size = (0.7 + 0.3 * show) * (1 + 0.07 * Math.sin(seconds * 1.6));
      c.fillStyle = '#fff';
      fill.forEach((amount, i) => {
        c.globalAlpha = show * (0.25 + 0.75 * amount);
        c.beginPath();
        c.arc((i - 1) * 72 * size, 0, 22 * size, 0, Math.PI * 2);
        c.fill();
      });
      c.restore();
    }

    function cut(text, font, max) {
      c.font = font;
      if (c.measureText(text).width <= max) return text;
      const chars = Array.from(text);
      while (chars.length > 1 && c.measureText(`${chars.join('').trimEnd()}…`).width > max) chars.pop();
      return `${chars.join('').trimEnd()}…`;
    }
    const names = [600, 400].map((weight, i) => `${weight} ${i ? 36 : 46}px ${family}`);
    const left = cover ? SIDE + 160 + 32 : SIDE;
    const heading = [cut(title, names[0], WIDTH - SIDE - left), cut(artist, names[1], WIDTH - SIDE - left)];
    function drawHeading() {
      if (cover) {
        const side = Math.min(cover.width, cover.height);
        c.imageSmoothingQuality = 'high';
        c.drawImage(cover, (cover.width - side) / 2, (cover.height - side) / 2, side, side, SIDE, 250, 160, 160);
      }
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      c.direction = 'ltr';
      c.fillStyle = '#fff';
      heading.forEach((text, i) => {
        if (!text) return;
        c.font = names[i];
        c.globalAlpha = i ? 0.74 : 1;
        c.fillText(text, left, heading[1] ? 302 + i * 56 : 330);
      });
      c.globalAlpha = 1;
    }

    // seconds conta do começo do vídeo; clip, em segundos da música.
    function draw(seconds, look) {
      const { clip, rate, duration, deep, turn } = look;
      k = canvas.width / WIDTH;
      c.setTransform(k, 0, 0, k, 0, 0);
      const lean = deep ? Model.camera(seconds, turn ? 1 : 0) : STILL;
      paper.paint(40 + seconds, lean);
      c.imageSmoothingQuality = 'low'; // a imagem já é um borrão
      c.drawImage(back, 0, 0, WIDTH, HEIGHT);
      drawHeading();
      c.fillStyle = '#fff';
      const time = clip.start + seconds * rate + offset;
      const first = clip.start + offset + (EARLY + LEAD) * rate;
      const now = Math.max(time + LEAD * rate, first);
      const until = clip.end + offset - TAIL * rate;
      const start = (n) => Model.startOf(list, n, rate);
      let i = Model.cueRow(list, now, rate);
      while (i > 0 && list[i].t > until && start(i) > first) i--;
      const item = list[i];
      if (!item) return;
      const next = list[i + 1] && list[i + 1].t <= until ? (start(i + 1) - now) / rate : Infinity;
      const age = (now - start(i)) / rate;
      // A linha que já estava na tela no começo aparece pronta: esse quadro vira a capa do vídeo.
      const ready = start(i) <= first;
      // A linha anterior ainda passa pela câmera enquanto esta chega de longe.
      const before = deep && !ready && list[i - 1] && !list[i - 1].gap ? Model.lineTiming(list, i - 1, rate, deep) : null;
      const passed = before ? before.leave + age * 1000 : 0;
      const drawBefore = () => { if (before && passed < before.exit) drawRow(i - 1, seconds, time, start(i - 1) <= first ? 1e6 : (now - start(i - 1)) / rate * 1000, passed, -1, look, lean); };
      if (item.gap) { drawGap(item, time, ready ? 9 : age, next, seconds, lean); drawBefore(); return; }
      const { leave } = Model.lineTiming(list, i, rate);
      const end = i === list.length - 1 ? (time - Model.finaleAt(list, duration + offset, rate)) / rate : -1;
      drawRow(i, seconds, time, ready ? 1e6 : age * 1000, leave - next * 1000, end, look, lean);
      drawBefore();
    }
    return { draw };
  }

  /* ── arquivo ── */
  const videoConfig = { codec: 'avc1.640028', width: WIDTH, height: HEIGHT, framerate: FPS, bitrate: 6_000_000, avc: { format: 'avc' } };
  const audioConfig = { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate: 160_000 };
  async function supported() {
    if (!window.VideoEncoder || !window.AudioEncoder) return false;
    try {
      const found = await Promise.all([VideoEncoder.isConfigSupported(videoConfig), AudioEncoder.isConfigSupported(audioConfig)]);
      return found.every((result) => result.supported);
    } catch (_) { return false; }
  }
  // Mais curto que setTimeout, que em aba escondida espera um segundo.
  const breathe = () => new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  });
  const COLOR = { bt709: 1, smpte170m: 6, bt470bg: 5, 'iec61966-2-1': 13 };

  /* Um codificador guarda os pacotes na ordem em que saem. */
  function collect(Encoder, config) {
    const samples = [];
    let failure = null, settings = null, wake = null, last = -Infinity;
    const encoder = new Encoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig && !settings) settings = meta.decoderConfig;
        if (chunk.timestamp < last) failure = new Error('Pacotes fora de ordem');
        last = chunk.timestamp;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({ data, key: chunk.type === 'key' });
        wake?.();
      },
      error: (err) => { failure = err; wake?.(); },
    });
    encoder.configure(config);
    const check = () => { if (failure) throw failure; };
    return {
      samples,
      get settings() { return settings; },
      async push(data, options) {
        check();
        encoder.encode(data, options);
        data.close();
        while (encoder.encodeQueueSize > 6 && !failure) await new Promise((resolve) => { wake = resolve; encoder.addEventListener('dequeue', resolve, { once: true }); });
        check();
      },
      async finish() { await encoder.flush(); check(); },
      close() { if (encoder.state !== 'closed') encoder.close(); },
    };
  }

  // Tira o clique das pontas do corte e baixa o que passaria do máximo.
  function polish(chans, frames) {
    const pair = V.stereo(chans).map((data) => {
      const out = new Float32Array(frames);
      out.set(data.subarray(0, frames));
      return out;
    });
    let peak = 0;
    for (const data of pair) for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(data[i]));
    const gain = peak > 0.98 ? 0.98 / peak : 1;
    const rise = Math.min(frames, RATE * 0.03), fall = Math.min(frames, RATE * 0.6);
    for (const data of pair) {
      for (let i = 0; i < frames; i++) data[i] *= gain;
      for (let i = 0; i < rise; i++) data[i] *= i / rise;
      for (let i = 0; i < fall; i++) data[frames - 1 - i] *= (i / fall) ** 1.5;
    }
    return pair;
  }

  async function encode({ canvas, draw, sound, seconds, signal, onProgress }) {
    const frames = Math.round(seconds * FPS);
    const pair = polish(sound, Math.round(frames / FPS * RATE));
    const video = collect(VideoEncoder, videoConfig);
    const audio = collect(AudioEncoder, audioConfig);
    try {
      const total = pair[0].length;
      for (let at = 0; at < total; at += FRAME) {
        signal.throwIfAborted();
        const n = Math.min(FRAME, total - at);
        const data = new Float32Array(n * 2);
        pair.forEach((source, ch) => data.set(source.subarray(at, at + n), ch * n));
        await audio.push(new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(at / RATE * 1e6), data }));
      }
      await audio.finish();
      for (let i = 0; i < frames; i++) {
        signal.throwIfAborted();
        draw(i / FPS);
        await video.push(new VideoFrame(canvas, { timestamp: Math.round(i / FPS * 1e6), duration: Math.round(1e6 / FPS) }), { keyFrame: i % (FPS * 2) === 0 });
        if (i % 3 === 0) { onProgress((i + 1) / frames, i / FPS); await breathe(); }
      }
      await video.finish();
      signal.throwIfAborted();
      const bytes = (description) => (ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description)).slice();
      const color = video.settings.colorSpace || {};
      return new Blob(V.mp4({
        seconds: frames / FPS,
        video: {
          width: WIDTH, height: HEIGHT, timescale: FPS * 1000, step: 1000, samples: video.samples, config: bytes(video.settings.description),
          color: COLOR[color.matrix] ? [COLOR[color.primaries] || 1, COLOR[color.transfer] || 1, COLOR[color.matrix]] : null, fullRange: color.fullRange,
        },
        audio: { channels: 2, timescale: RATE, step: FRAME, skip: 0, bitrate: audioConfig.bitrate, samples: audio.samples, config: bytes(audio.settings.description) },
      }), { type: 'video/mp4' });
    } finally {
      video.close();
      audio.close();
    }
  }

  // A página não pode ler uma imagem de outro site; o servidor local busca a capa.
  async function readCover(src) {
    if (!src) return null;
    if (/^(data|blob):/.test(src)) {
      const holder = new Image();
      holder.src = src;
      await holder.decode();
      return createImageBitmap(holder);
    }
    const response = await fetch('/api/media/cover', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: src }) });
    if (!response.ok) throw new Error('Capa indisponível');
    return createImageBitmap(await response.blob());
  }

  /* host: o da tela da letra, mais list(), offset(), heading(), track(), createArt, region(), regionStart(), setRegion(r, a),
           holdable(botão, ação), play(), pause(), peaks(), timeText(t), fileName(título), sound(trecho, taxa), onBack() */
  function create(host) {
    const el = {
      root: $('clip'), preview: $('clipPreview'), bar: $('clipBar'), wave: $('clipWave'), range: $('clipRange'), now: $('clipNow'),
      start: $('clipStart'), end: $('clipEnd'), startText: $('clipStartText'), endText: $('clipEndText'), lengths: $('clipLengths'), looks: $('clipLooks'), info: $('clipInfo'),
      make: $('clipMake'), play: $('clipPlay'), back: $('clipBack'), progress: $('clipProgress'), message: $('clipMessage'),
    };
    let on = false;
    let clip = null;
    let before = null;        // trecho A-B que a pessoa já tinha no editor
    let mark = null;          // ou só o A, esperando o B
    let song = null;
    let rate = 0;
    let scene = null;
    let cover = null;
    let coverOf = null;
    let working = null;       // AbortController da geração
    let drag = null;
    let able = true;
    let deep = false;         // letra com profundidade, como na tela de onde a pessoa veio
    let playing = null;

    const say = (text = '') => { el.message.textContent = text; el.message.hidden = !text; };
    const duration = () => host.duration() || 0;
    const cuts = (rows) => rows.map((row) => Math.max(0, row.t - host.offset() - EARLY * rate)).filter((t) => t < duration());
    const marks = () => cuts(host.list());
    const timing = () => ({ clip, rate, duration: duration(), deep, turn: deep ? host.turn() : null });
    const makeScene = (canvas) => createScene({ canvas, art: host.createArt, cover, ...host.heading(), list: host.list(), offset: host.offset(), track: host.track() });

    function paint() {
      const total = duration() || 1;
      const seconds = V.span(clip, rate);
      el.range.style.left = `${clip.start / total * 100}%`;
      el.range.style.width = `${(clip.end - clip.start) / total * 100}%`;
      for (const [node, text, value] of [[el.start, el.startText, clip.start], [el.end, el.endText, clip.end]]) {
        text.textContent = host.timeText(value);
        node.setAttribute('aria-valuemin', '0');
        node.setAttribute('aria-valuemax', (total / rate).toFixed(1));
        node.setAttribute('aria-valuenow', (value / rate).toFixed(1));
        node.setAttribute('aria-valuetext', host.timeText(value));
      }
      el.lengths.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(Math.abs(+button.dataset.seconds - seconds) < 0.05)));
      el.info.textContent = `${seconds.toFixed(1).replace('.', ',')} s de vídeo, em pé (${WIDTH} × ${HEIGHT}), com a velocidade e os efeitos de agora.`;
    }
    function drawWave() {
      const peaks = host.peaks();
      const { width, height } = el.wave.getBoundingClientRect();
      if (!width || !peaks) return;
      const dpr = Math.min(2, devicePixelRatio || 1);
      el.wave.width = Math.round(width * dpr);
      el.wave.height = Math.round(height * dpr);
      const c = el.wave.getContext('2d');
      const step = 3 * dpr, bars = Math.floor(el.wave.width / step);
      c.fillStyle = 'rgb(255 255 255 / 0.62)';
      for (let i = 0; i < bars; i++) {
        let top = 0;
        const to = Math.max(Math.floor(i / bars * peaks.n) + 1, Math.floor((i + 1) / bars * peaks.n));
        for (let j = Math.floor(i / bars * peaks.n); j < to; j++) top = Math.max(top, Math.abs(peaks.min[j]), Math.abs(peaks.max[j]));
        const h = Math.max(dpr, Math.min(1, top * (peaks.gain || 1)) * el.wave.height * 0.86);
        c.fillRect(i * step, (el.wave.height - h) / 2, step - dpr, h);
      }
    }

    /* Durante o arrasto só a tela muda; ao soltar, o trecho passa a valer no som. */
    function set(next, { commit = true, from = next.start } = {}) {
      clip = next;
      paint();
      if (!commit) return;
      host.setRegion({ ...clip });
      host.seek(from);
    }
    // Quem mexeu no fim quer ouvir o fim.
    const near = (edge) => (edge === 'end' ? Math.max(clip.start, clip.end - 3 * rate) : clip.start);
    function move(edge, to, options = {}) {
      const next = V.dragClip(clip, edge, to, duration(), rate);
      set(next, options);
      if (options.commit !== false) host.seek(near(edge));
    }

    const timeAt = (e) => {
      const box = el.bar.getBoundingClientRect();
      return (e.clientX - box.left) / box.width * duration();
    };
    el.bar.addEventListener('pointerdown', (e) => {
      if (e.button || !clip || working || drag) return;
      e.preventDefault();
      const edge = e.target === el.start ? 'start' : e.target === el.end ? 'end' : 'move';
      const at = timeAt(e);
      if (edge === 'move' && (at < clip.start || at > clip.end)) set(V.dragClip(clip, 'move', at, duration(), rate), { commit: false });
      drag = { id: e.pointerId, edge, grab: at - (edge === 'end' ? clip.end : clip.start), first: clip };
      el.bar.setPointerCapture(e.pointerId);
      (edge === 'end' ? el.end : el.start).focus({ preventScroll: true, focusVisible: false });
    });
    el.bar.addEventListener('pointermove', (e) => {
      if (drag?.id !== e.pointerId) return;
      const reach = Math.min(1.2 * rate, 9 / el.bar.clientWidth * duration());
      const to = V.snap(timeAt(e) - drag.grab, marks(), reach);
      // Do trecho de antes do arrasto: passar do limite e voltar devolve a outra ponta.
      set(V.dragClip(drag.first, drag.edge, to, duration(), rate), { commit: false });
    });
    const drop = (e) => {
      if (drag?.id !== e.pointerId) return;
      const { edge } = drag;
      drag = null;
      set(clip, { from: near(edge) });
    };
    el.bar.addEventListener('pointerup', drop);
    el.bar.addEventListener('pointercancel', drop);
    for (const [node, edge] of [[el.start, 'start'], [el.end, 'end']]) {
      node.addEventListener('keydown', (e) => {
        if (working || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === ' ') { e.preventDefault(); if (!e.repeat) el.play.click(); return; }
        const value = clip[edge];
        const line = (dir) => (dir > 0 ? marks().find((t) => t > value + 0.05) ?? duration() : marks().filter((t) => t < value - 0.05).pop() ?? 0);
        const to = {
          ArrowLeft: value - 0.1 * rate, ArrowDown: value - 0.1 * rate, ArrowRight: value + 0.1 * rate, ArrowUp: value + 0.1 * rate,
          PageDown: line(-1), PageUp: line(1), Home: 0, End: duration(),
        }[e.key];
        if (to == null) return;
        e.preventDefault();
        e.stopPropagation();
        move(edge, to);
      });
    }
    for (const [id, edge, by] of [['clipStartLess', 'start', -1], ['clipStartMore', 'start', 1], ['clipEndLess', 'end', -1], ['clipEndMore', 'end', 1]]) {
      host.holdable($(id), () => move(edge, clip[edge] + by * 0.1 * rate));
    }
    for (const seconds of LENGTHS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn--preset';
      button.textContent = `${seconds} s`;
      button.dataset.seconds = String(seconds);
      button.addEventListener('click', () => set(V.fitClip(clip.start, clip.start + seconds * rate, duration(), rate)));
      el.lengths.append(button);
    }

    function look(value) {
      deep = value;
      for (const button of el.looks.children) button.setAttribute('aria-pressed', String((button.dataset.deep === 'yes') === deep));
    }
    // A prévia passa de uma animação para a outra: o último quadro some por cima da nova.
    const VEIL_MS = 300;
    let veil = null;
    for (const button of el.looks.children) button.addEventListener('click', () => {
      const value = button.dataset.deep === 'yes';
      if (value !== deep && !window.Motion.reduced()) {
        const last = document.createElement('canvas');
        last.width = el.preview.width;
        last.height = el.preview.height;
        last.getContext('2d').drawImage(el.preview, 0, 0);
        veil = { last, at: performance.now() };
      }
      look(value);
    });
    function paintVeil() {
      if (!veil) return;
      const left = 1 - V.easeSway(Math.min(1, (performance.now() - veil.at) / VEIL_MS));
      if (left <= 0) { veil = null; return; }
      const c = el.preview.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = left;
      c.drawImage(veil.last, 0, 0, el.preview.width, el.preview.height);
      c.globalAlpha = 1;
    }

    el.play.addEventListener('click', () => {
      if (host.playing()) { host.pause(); return; }
      if (host.time() < clip.start - 0.05 || host.time() >= clip.end - 0.05) host.seek(clip.start);
      host.play();
    });
    el.back.addEventListener('click', () => host.onBack());

    /* ── gerar ── */
    function busy(value) {
      el.root.classList.toggle('is-working', value);
      el.make.textContent = value ? 'Cancelar' : 'Gerar vídeo';
      el.make.classList.toggle('btn--primary', !value);
      el.make.classList.toggle('btn--outline', value);
      el.progress.hidden = !value;
      progress(0);
      el.root.querySelectorAll('button').forEach((button) => { if (button !== el.make) button.disabled = value; });
      for (const node of [el.start, el.end]) { node.tabIndex = value ? -1 : 0; node.setAttribute('aria-disabled', String(value)); }
    }
    function progress(p) {
      el.progress.setAttribute('aria-valuenow', String(Math.round(p * 100)));
      el.progress.firstElementChild.style.scale = `${p} 1`;
    }
    async function make() {
      if (working) { working.abort(); return; }
      const control = working = new AbortController();
      const { signal } = control;
      const wanted = timing();
      const name = host.fileName(host.heading().title);
      const seconds = V.span(clip, rate);
      host.pause();
      busy(true);
      say('Preparando o som…');
      // Cancelar vale na hora, sem esperar o som ou a capa.
      const cancelled = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      cancelled.catch(() => {});
      let done = '';
      try {
        const canvas = document.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        const [sound] = await Promise.race([cancelled, Promise.all([host.sound(wanted.clip, RATE), document.fonts.load(`700 40px ${FONT()}`), coverReady])]);
        signal.throwIfAborted();
        for (const track = host.track(); track && !track.done;) { track.work(20); await breathe(); signal.throwIfAborted(); }
        const film = makeScene(canvas);
        const shown = el.preview.getContext('2d');
        say('Gerando o vídeo…');
        const blob = await encode({
          canvas, sound, seconds, signal,
          draw: (t) => film.draw(t, wanted),
          onProgress: (p) => { progress(p); shown.setTransform(1, 0, 0, 1, 0, 0); shown.drawImage(canvas, 0, 0, el.preview.width, el.preview.height); },
        });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        done = `Vídeo salvo: ${name} (${(blob.size / 1e6).toFixed(1).replace('.', ',')} MB).`;
      } catch (err) {
        done = signal.aborted ? '' : 'O vídeo não ficou pronto. Tente um trecho menor ou feche outras abas pesadas.';
        if (!signal.aborted) console.error('Vídeo da letra:', err);
      }
      if (working !== control) return;
      working = null;
      busy(false);
      say(done);
      refresh(); // o tempo da letra pode ter mudado enquanto gerava
      if (on) { host.seek(clip.start); el.make.focus({ preventScroll: true, focusVisible: false }); }
    }
    el.make.addEventListener('click', make);

    /* ── abrir, desenhar e fechar ── */
    let coverReady = Promise.resolve();
    function loadCover() {
      const src = host.song()?.thumbnail || '';
      if (coverOf === src) return;
      coverOf = src;
      cover = null;
      coverReady = readCover(src).catch(() => {
        if (coverOf !== src) return null;
        coverOf = null; // na próxima vez tenta de novo
        if (on) say('O vídeo vai sair sem a capa: não deu para baixar a imagem.');
        return null;
      })
        .then((image) => { if (coverOf === src) { cover = image; if (on) scene = makeScene(el.preview); } });
    }
    function firstClip() {
      const list = host.list();
      const now = host.time() + host.offset();
      const next = list.find((row) => row.end > now);
      const from = next?.gap ? list.find((row) => !row.gap && row.t > now) : null;
      return V.firstClip(from ? from.t - host.offset() : host.time(), cuts(list.filter((row) => !row.gap)), duration(), rate);
    }
    async function open() {
      if (on) return;
      on = true;
      rate = host.rate();
      before = host.region();
      mark = host.regionStart();
      song = host.song();
      look(host.view() === 'depth');
      el.root.hidden = false;
      say();
      const length = before ? V.span(before, rate) : 0;
      const usable = length >= V.CLIP_MIN && length <= V.CLIP_MAX;
      scene = null;
      loadCover();
      scene = makeScene(el.preview);
      set(usable ? { ...before } : firstClip());
      drawWave();
      el.play.focus({ preventScroll: true, focusVisible: false });
      able = await supported();
      if (!on) return;
      el.make.disabled = !able;
      if (!able) say('Este navegador não gera MP4 com som. Abra o VARISPEED no Chrome ou no Edge, no computador em que ele roda.');
    }
    function close() {
      if (!on) return;
      on = false;
      working?.abort();
      working = null;
      busy(false);
      drag = null;
      veil = null;
      scene = null;
      el.root.hidden = true;
      if (host.song() === song) host.setRegion(before, mark);
    }
    // Esc cancela a geração; parado, volta para a letra.
    function back() { if (working) working.abort(); else host.onBack(); }

    function frame() {
      if (!on || !scene || working || host.song() !== song) return;
      if (rate !== host.rate()) {
        rate = host.rate();
        set(V.fitClip(clip.start, clip.end, duration(), rate), { from: host.time() });
      }
      if (playing !== host.playing()) {
        playing = host.playing();
        el.play.textContent = playing ? 'Pausar' : 'Tocar trecho';
      }
      const time = drag ? (drag.edge === 'end' ? clip.end - 0.05 : clip.start) : host.time();
      const at = Math.max(clip.start, Math.min(clip.end, time));
      const box = el.preview.getBoundingClientRect();
      const width = Math.min(WIDTH, Math.max(180, Math.round(box.width * Math.min(2, devicePixelRatio || 1))));
      if (el.preview.width !== width) { el.preview.width = width; el.preview.height = Math.round(width * HEIGHT / WIDTH); }
      scene.draw((at - clip.start) / rate, timing());
      paintVeil();
      el.now.style.left = `${at / (duration() || 1) * 100}%`;
    }
    new ResizeObserver(() => { if (on) drawWave(); }).observe(el.wave);

    // O ajuste do tempo da letra muda a cena.
    function refresh() { if (on && !working) scene = makeScene(el.preview); }

    // Um .lrc solto no meio da geração jogaria o vídeo fora.
    function refuse() {
      if (working) say('O vídeo está sendo gerado. Cancele antes de trocar a letra.');
      return Boolean(working);
    }

    return { open, close, back, frame, refresh, refuse, get busy() { return Boolean(working); } };
  }

  return { create };
})();
