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
  const TAIL = V.LINE_SEEN;     // uma linha que só apareceria no fim não entra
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
  function createScene({ canvas, art, mural, cover, waiting, title, artist, list, track }) {
    let offset = 0;             // tempo da letra: muda sem refazer a cena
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
    function row(i, rate, deep, turn, zoom) {
      const key = `${i} ${rate} ${deep} ${turn?.own} ${zoom}`;
      if (rows.has(key)) return rows.get(key);
      const { enter, stretch, exit, arrive } = Model.lineTiming(list, i, rate, deep);
      const texts = list[i].text.split('\n');
      let base = SIZE * Model.lineFit(list[i].text) * zoom;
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
      const lines = turn ? Model.splitRows(blocks.flatMap((block) => block.places), i, SIZE, WIDTH / 2 - 24, turn.own, turn.force) : [];
      const made = { blocks, lines, arrive, exit };
      rows.set(key, made);
      return made;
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
      for (const { text, x, y, pose, row: line, turn } of block.places) {
        const { shade } = pose;
        if (shade.alpha < 0.004) continue;
        c.save();
        c.letterSpacing = `${-0.02 * block.size}px`;
        c.shadowColor = `rgb(0 0 0 / ${0.9 * shade.alpha})`;
        const off = { x: 0, y: shade.y * block.size, z: shade.z }, to = line ? Model.rotate(off, turn) : off;
        const scale = into({ x: x + pose.x + to.x, y: y + pose.y + to.y, z: pose.z + to.z }, lean, turn, -AWAY);
        c.shadowBlur = 0.2 * block.size * scale * k;
        c.fillText(text, 0, 0);
        c.restore();
      }
      c.shadowOffsetX = 0;
    }

    function drawRow(i, seconds, time, age, gone, end, { rate, deep, turn, zoom }, lean) {
      const { blocks, lines, arrive, exit } = row(i, rate, deep, turn, zoom);
      for (const line of lines) line.turn = Model.rowTurn(line, seconds, Math.min(turn.force, line.limit), turn.own);
      const out = gone > 0 ? Model.leaving(gone, exit) : { push: 0, dim: 0 };
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      blocks.forEach((block, j) => {
        c.font = `700 ${block.size}px ${family}`;
        c.direction = block.rtl ? 'rtl' : 'ltr';
        for (const place of block.places) {
          place.pose = !deep ? HERE : Model.place(place, { up: place.timed ? Model.lift(place.voice, time) : 0, ...Model.entering(age, block.plan[place.first].at, arrive), ...out }, SIZE, lean, place.row?.turn);
          place.turn = place.row?.turn;
          if (place.turn && turn.words) {
            place.turn = Model.wordTurn(place, place.turn, seconds, turn.force, place.timed ? Model.voicing(place.voice, time) : undefined);
            place.pose.y += place.turn.bob;
          }
        }
        if (deep) drawShades(block, lean);
        block.glyphs.forEach((glyph, n) => {
          if (glyph.char === ' ') return;
          const pose = V.glyphPose(block.plan[n], age, gone, block.outs[n]);
          if (pose.alpha <= 0.002) return;
          const shine = Model.finale(end, n, block.glyphs.length);
          const alpha = pose.alpha * (j ? 0.74 : 1);
          const { pose: word, row: line } = glyph.place;
          // Na palavra prolongada, a letra sobe, cresce e brilha como na tela.
          const up = glyph.word?.held ? Model.swell(glyph.word, glyph.at / (glyph.word.width + EDGE * block.size), time) : 0;
          let spot = { x: glyph.x + pose.dx + word.x, y: glyph.y + pose.dy + word.y - ((shine ? shine.lift * 0.05 : 0) + up * 0.07) * block.size, z: word.z };
          const { turn: own } = glyph.place;
          // A letra vira junto com a palavra, em volta do centro dela.
          if (line) {
            const middle = { x: glyph.place.x + word.x, y: glyph.place.y + word.y };
            const to = Model.rotate({ x: spot.x - middle.x, y: spot.y - middle.y }, own);
            spot = { x: middle.x + to.x, y: middle.y + to.y, z: word.z + to.z };
          }
          const seen = Model.project(spot, lean, VIEW, own);
          const x = WIDTH / 2 + seen.x, y = MIDDLE + seen.y;
          const put = (dx) => {
            c.save();
            into(spot, lean, own, dx);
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
    // Com a capa a caminho, o título já nasce no lugar dele.
    const left = cover || waiting ? SIDE + 160 + 32 : SIDE;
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

    /* ── palavras em movimento ──
       As cenas são as da letra inteira; limit() mostra só as do trecho. A frase de antes do
       corte só aparece quando divide a cena com a primeira. */
    const FILM = { width: WIDTH, height: 1180 };
    let film = null, filmKey = '';
    function drawMoving(seconds, time, from, until, first, { clip, duration, rate, zoom }) {
      const key = `${rate} ${zoom}`;
      if (key !== filmKey) {
        filmKey = key;
        film = mural({ ...FILM, rate, size: zoom, list });
      }
      // Pelos começos das linhas: arrastar a ponta do corte só refaz as contas quando uma linha entra ou sai.
      const last = list.findLast((row) => row.t <= until);
      film.limit(list[from].t, (list[list.indexOf(last) + 1]?.t ?? Infinity) - 0.001);
      // Um corte que acaba junto com a voz não tem tempo de reorganizar a frase.
      const end = film.ending(Model.finaleAt(list, duration + offset, rate), duration + offset), room = (clip.end + offset - end) / rate;
      film.draw(c, { time, sway: seconds, k, y: MIDDLE - FILM.height / 2 + 30, ready: first, roof: true, finale: room < 1.6 ? null : { age: (time - end) / rate, force: 1, room } });
    }

    // seconds conta do começo do vídeo; clip, em segundos da música.
    function draw(seconds, look) {
      const { clip, rate, duration, deep, turn, kind } = look;
      offset = look.offset;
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
      if (kind === 'moving') {
        const from = Math.max(0, Model.cueRow(list, first, rate)), row = list[i];
        const next = list[i + 1] && list[i + 1].t <= until ? (list[i + 1].t - time) / rate - 0.3 : Infinity;
        if (row?.gap && next > 0) drawGap(row, time, start(i) <= first ? 9 : (now - start(i)) / rate, next, seconds, lean);
        drawMoving(seconds, time, from, until, first, look);
        return;
      }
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

  const bytes = (description) => (ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description)).slice();

  /* ── só o som ── A exportação em M4A usa o mesmo codificador e a mesma caixa do vídeo. */
  const SOUND_BITRATE = 192_000;
  const soundConfig = (rate, channels) => ({ codec: 'mp4a.40.2', sampleRate: rate, numberOfChannels: channels, bitrate: SOUND_BITRATE });
  async function canEncodeSound() {
    if (!window.AudioEncoder) return false;
    try {
      const found = await Promise.all([44100, 48000].flatMap((rate) => [1, 2].map((channels) => AudioEncoder.isConfigSupported(soundConfig(rate, channels)))));
      return found.every((result) => result.supported);
    } catch (_) { return false; }
  }
  async function encodeSound(parts, rate, gain = 1) {
    const total = parts[0].length;
    const BLOCK = FRAME * 32;
    const audio = collect(AudioEncoder, soundConfig(rate, parts.length));
    try {
      for (let at = 0; at < total; at += BLOCK) {
        const n = Math.min(BLOCK, total - at);
        const data = new Float32Array(n * parts.length);
        parts.forEach((source, ch) => { for (let i = 0; i < n; i++) data[ch * n + i] = source[at + i] * gain; });
        await audio.push(new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: parts.length, timestamp: Math.round(at / rate * 1e6), data }));
      }
      await audio.finish();
      return new Blob(V.mp4({
        seconds: total / rate,
        audio: { channels: parts.length, timescale: rate, step: FRAME, skip: 0, bitrate: SOUND_BITRATE, samples: audio.samples, config: bytes(audio.settings.description) },
      }), { type: 'audio/mp4' });
    } finally { audio.close(); }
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

  /* ── onda do corte ──
     Desenha a música entre view.from e view.to, com as barras claras dentro do trecho. Com
     lines, marca o começo de cada linha da letra e escreve o texto embaixo da onda. */
  const LANE = 26;              // altura do texto, em px de tela
  function drawCut(canvas, { view, clip, bars, lines = [], fresh = true }) {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (fresh) { canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr); }
    const c = canvas.getContext('2d');
    const x = (t) => (t - view.from) / (view.to - view.from) * width;
    const tall = height - (lines.length ? LANE : 0);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, width, height);
    c.font = `500 12px ${getComputedStyle(canvas).fontFamily}`;
    c.textBaseline = 'middle';
    const paint = (force) => {
      c.fillStyle = '#fff';
      for (const bar of bars) {
        const h = Math.max(1, bar.h * tall * 0.86);
        c.globalAlpha = bar.alpha * force;
        c.fillRect(bar.x, (tall - h) / 2, 2, h);
      }
      lines.forEach((line, i) => {
        const left = x(line.at), right = x(lines[i + 1]?.at ?? view.to);
        if (right < 0 || left > width) return;
        c.globalAlpha = 0.5 * force;
        c.fillStyle = '#fff';
        c.fillRect(Math.round(left), tall - 6, 1, height - tall + 6);
        // A linha que começou antes da janela deixa o texto na borda.
        const from = Math.max(left, 0) + 6, room = Math.min(right, width) - from - 2;
        if (line.gap || room < 10) return;
        const fade = c.createLinearGradient(from + room - Math.min(16, room / 2), 0, from + room, 0);
        fade.addColorStop(0, '#fff');
        fade.addColorStop(1, 'rgb(255 255 255 / 0)');
        c.globalAlpha = Math.min(1, force * 1.15);
        c.fillStyle = c.measureText(line.text).width > room ? fade : '#fff';
        c.save();
        c.beginPath();
        c.rect(from, tall, room, LANE);
        c.clip();
        c.fillText(line.text, from, tall + LANE / 2);
        c.restore();
      });
      c.globalAlpha = 1;
    };
    paint(0.44);
    c.save();
    c.beginPath();
    c.rect(x(clip.start), 0, x(clip.end) - x(clip.start), height);
    c.clip();
    c.clearRect(0, 0, width, height);
    paint(0.95);
    c.restore();
  }

  /* host: o da tela da letra, mais list(), offset(), heading(), track(), createArt, createMural(opções), region(), regionStart(), setRegion(r, a),
           holdable(botão, ação), play(), pause(), peaks(), buffer(), timeText(t), readTime(texto), fileName(título), sound(trecho, taxa), onBack() */
  function create(host) {
    const el = {
      root: $('clip'), preview: $('clipPreview'), cut: $('clip').querySelector('.clip__cut'), map: $('clipMap'), mapWave: $('clipMapWave'), block: $('clipBlock'),
      bar: $('clipBar'), wave: $('clipWave'), range: $('clipRange'), now: $('clipNow'), clock: $('clipClock'),
      start: $('clipStart'), end: $('clipEnd'), startText: $('clipStartText'), endText: $('clipEndText'), startWords: $('clipStartWords'), endWords: $('clipEndWords'), lengths: $('clipLengths'), looks: $('clipLooks'), info: $('clipInfo'),
      make: $('clipMake'), play: $('clipPlay'), back: $('clipBack'), progress: $('clipProgress'), message: $('clipMessage'), left: $('clipLeft'),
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
    let loading = false;      // a capa ainda não chegou
    let working = null;       // AbortController da geração
    let drag = null;
    let able = true;
    let kind = 'line';        // a animação: 'line', 'depth' ou 'moving', como na tela de onde a pessoa veio
    let playing = null;

    const say = (text = '') => { el.message.textContent = text; el.message.hidden = !text; };
    const duration = () => host.duration() || 0;
    const cuts = (rows) => rows.map((row) => Math.max(0, row.t - host.offset() - EARLY * rate)).filter((t) => t < duration());
    const marks = () => cuts(host.list());
    // As linhas da letra no tempo da música, já com a folga do corte.
    const lines = () => host.list().map((row, i, list) => ({
      at: Math.max(0, row.t - host.offset() - EARLY * rate), gap: row.gap, text: row.gap ? '' : row.text.split('\n')[0],
      end: Math.min(duration(), (list[i + 1] ? list[i + 1].t - EARLY * rate : row.voiced ?? Infinity) - host.offset()),
    }));
    const timing = () => ({ zoom: host.size(), clip, rate, duration: duration(), offset: host.offset(), kind, deep: kind === 'depth', turn: kind === 'depth' ? host.turn() : null });
    const makeScene = (canvas) => createScene({ canvas, art: host.createArt, mural: host.createMural, cover, waiting: loading, ...host.heading(), list: host.list(), track: host.track() });

    /* ── a janela da barra ampliada ──
       view é o que aparece agora e goal, para onde ela vai. byHand fica ligado quando a
       pessoa aproxima ou anda na barra: daí em diante a janela não se ajusta sozinha. */
    let view = { from: 0, to: 1 };
    let goal = view;
    let speed = { from: 0, to: 0 };
    let byHand = false;
    let waves = null;         // níveis da onda e as linhas, refeitos quando a música ou a letra muda
    let drawn = '';
    function aim(next, now = false) {
      goal = next;
      if (now || window.Motion.reduced()) { view = { ...next }; speed = { from: 0, to: 0 }; }
    }
    const frameClip = (now) => { byHand = false; aim(V.viewClip(clip, duration(), rate), now); };
    // Depois de uma mudança, as pontas continuam à vista.
    function settle(edge) {
      if (!byHand) { if (!V.viewHolds(goal, clip, duration())) frameClip(); return; }
      if (!edge) return;
      const length = goal.to - goal.from, at = clip[edge];
      if (at < goal.from + length * 0.03) aim(V.placeView(at - length * 0.15, length, duration(), rate));
      else if (at > goal.to - length * 0.03) aim(V.placeView(at - length * 0.85, length, duration(), rate));
    }
    function zoom(by, at) {
      byHand = true;
      aim(V.zoomView(goal, by, at, duration(), rate));
      if (goal.to - goal.from >= duration() - 0.01) byHand = false;
    }
    function glide(dt) {
      const still = window.Motion.reduced();
      const run = (at, to, v, side, pull) => {
        const left = Model.springStep(at[side] - to[side], v[side], dt, pull);
        const done = still || (Math.abs(left.d) < 1e-4 && Math.abs(left.v) < 1e-3);
        at[side] = to[side] + (done ? 0 : left.d);
        v[side] = done ? 0 : left.v;
      };
      for (const side of ['from', 'to']) run(view, goal, speed, side, 13);
      for (const side of ['start', 'end']) run(shown, clip, drift, side, drag ? 60 : 12);
    }
    /* As pontas que aparecem. Elas correm até as do trecho em vez de saltar, quando um botão
       muda a duração ou quando uma ponta gruda numa linha. */
    let shown = { start: 0, end: 1 };
    let drift = { start: 0, end: 0 };
    const share = (t) => (t - view.from) / (view.to - view.from);

    function gather() {
      const peaks = host.peaks();
      waves = peaks ? { levels: V.peakLevels(peaks), step: duration() / peaks.n, gain: peaks.gain || 1, lines: lines() } : null;
      drawn = '';
      known.clear();
      if (waves) drawCut(el.mapWave, { view: { from: 0, to: duration() }, clip: { start: 0, end: 0 }, bars: V.waveBars({ ...waves, view: { from: 0, to: duration() }, width: el.mapWave.clientWidth }) });
    }
    // O pico entre dois instantes, lido do áudio: só com muita ampliação. As barras são sempre
    // os mesmos pedaços da música, então cada uma é lida uma vez.
    const known = new Map();
    function fine(from, to) {
      const key = `${from} ${to}`;
      if (!known.has(key)) known.set(key, loudest(from, to));
      return known.get(key);
    }
    function loudest(from, to) {
      const sound = host.buffer();
      if (!sound) return 0;
      let top = 0;
      const first = Math.max(0, Math.floor(from * sound.sampleRate)), last = Math.min(sound.length, Math.ceil(to * sound.sampleRate));
      const chans = Array.from({ length: sound.numberOfChannels }, (_, ch) => sound.getChannelData(ch));
      for (let i = first; i < last; i++) {
        let v = 0;
        for (const data of chans) v += data[i];
        top = Math.max(top, Math.abs(v));
      }
      return Math.min(1, top / chans.length * waves.gain);
    }
    function drawBar() {
      const key = [view.from, view.to, shown.start, shown.end].map((t) => t.toFixed(4)).join();
      if (!waves || key === drawn) return;
      const fresh = !drawn;
      drawn = key;
      const width = el.wave.clientWidth;
      drawCut(el.wave, { view, clip: shown, lines: waves.lines, fresh, bars: V.waveBars({ ...waves, view, width, fine }) });
      const inside = (t) => Math.max(0, Math.min(1, share(t)));
      el.range.style.left = `${inside(shown.start) * 100}%`;
      el.range.style.width = `${(inside(shown.end) - inside(shown.start)) * 100}%`;
      const total = duration() || 1;
      el.block.style.left = `${shown.start / total * 100}%`;
      el.block.style.width = `${(shown.end - shown.start) / total * 100}%`;
      for (const [node, t] of [[el.start, shown.start], [el.end, shown.end]]) {
        const at = share(t);
        node.style.left = `${Math.max(0, Math.min(1, at)) * 100}%`;
        node.classList.toggle('is-away', at < -0.001 || at > 1.001);
      }
    }

    function paint() {
      const total = duration() || 1;
      const seconds = V.span(clip, rate);
      for (const [node, field, value] of [[el.start, el.startText, clip.start], [el.end, el.endText, clip.end], [el.block, null, clip.start]]) {
        if (field) { field.value = host.timeText(value); field.removeAttribute('aria-invalid'); }
        node.setAttribute('aria-valuemin', '0');
        node.setAttribute('aria-valuemax', (total / rate).toFixed(1));
        node.setAttribute('aria-valuenow', (value / rate).toFixed(1));
        node.setAttribute('aria-valuetext', host.timeText(value));
      }
      const rows = lines();
      for (const [node, edge] of [[el.startWords, 'start'], [el.endWords, 'end']]) {
        const found = V.edgeLine(rows, edge, clip[edge], rate);
        const here = rows[found?.i];
        // Num trecho sem voz, a frase vizinha é que situa a ponta.
        const beside = edge === 'start' ? rows.find((row, i) => i > (found?.i ?? -1) && !row.gap) : here?.gap && rows[found.i - 1];
        const text = here && !here.gap && !found.past ? (found.whole ? here.text : `No meio de: ${here.text}`)
          : beside ? `${edge === 'start' ? 'Antes' : 'Depois'} de: ${beside.text}` : 'Trecho sem voz';
        node.textContent = text;
        node.title = text;
      }
      el.lengths.querySelectorAll('button').forEach((button) => button.setAttribute('aria-pressed', String(Math.abs(+button.dataset.seconds - seconds) < 0.05)));
      el.info.textContent = `, em pé (${WIDTH} × ${HEIGHT}), com a velocidade e os efeitos de agora.`;
    }

    /* Durante o arrasto só a tela muda; ao soltar, o trecho passa a valer no som. Com from
       nulo, a música segue de onde está. */
    function set(next, { commit = true, from = next.start } = {}) {
      clip = next;
      paint();
      if (!commit) return;
      host.setRegion({ ...clip });
      if (from != null) host.seek(from);
    }
    // Quem mexeu no fim quer ouvir o fim.
    const near = (edge) => (edge === 'end' ? Math.max(clip.start, clip.end - 3 * rate) : clip.start);
    function move(edge, to) {
      set(V.dragClip(clip, edge, to, duration(), rate), { from: null });
      host.seek(near(edge));
      settle(edge === 'move' ? 'start' : edge);
    }
    const fresh = (change) => { change(); frameClip(); };
    // A linha vizinha. No fim, a linha de antes é a que deixa de entrar.
    function line(value, dir) {
      const all = marks();
      return dir > 0 ? all.find((t) => t > value + 0.05) ?? duration() : all.filter((t) => t < value - 0.05).pop() ?? 0;
    }

    /* ── arrastar ──
       Na barra ampliada: as pontas, o trecho inteiro ou, fora dele, a própria barra. No mapa,
       o trecho inteiro. Perto da borda, a barra anda sozinha. */
    const CLICK = 3;            // até aqui, em px, é um clique
    const whole = () => ({ from: 0, to: duration() });
    function begin(e, node, edge, grab, span) {
      drag = { id: e.pointerId, node, edge, grab, span, first: clip, home: goal, x0: e.clientX, x: e.clientX, free: e.altKey, moved: false };
      node.setPointerCapture(e.pointerId);
      el.cut.classList.toggle('is-pulling', edge === 'start' || edge === 'end');
      el.cut.classList.toggle('is-dragging', edge === 'move' || edge === 'pan');
    }
    const timeAt = (node, x, { from, to }) => {
      const box = node.getBoundingClientRect();
      return from + (x - box.left) / box.width * (to - from);
    };
    const ready = (e) => {
      if (e.button || !clip || working || drag) return false;
      // O tempo que estava sendo digitado vale antes de o arrasto começar.
      if (document.activeElement === el.startText || document.activeElement === el.endText) document.activeElement.blur();
      return true;
    };
    el.bar.addEventListener('pointerdown', (e) => {
      if (!ready(e)) return;
      e.preventDefault();
      const box = el.bar.getBoundingClientRect();
      const [toStart, toEnd] = [clip.start, clip.end].map((t) => Math.abs(e.clientX - box.left - share(t) * box.width));
      const at = timeAt(el.bar, e.clientX, view);
      const edge = Math.min(toStart, toEnd) <= 14 ? (toStart < toEnd || (toStart === toEnd && at < clip.start) ? 'start' : 'end')
        : at > clip.start && at < clip.end ? 'move' : 'pan';
      begin(e, el.bar, edge, edge === 'pan' ? at : at - (edge === 'end' ? clip.end : clip.start), null);
      if (edge === 'start' || edge === 'end') el[edge].focus({ preventScroll: true, focusVisible: false });
    });
    el.map.addEventListener('pointerdown', (e) => {
      if (!ready(e)) return;
      e.preventDefault();
      const at = timeAt(el.map, e.clientX, whole());
      const inside = at >= clip.start && at <= clip.end;
      begin(e, el.map, 'move', inside ? at - clip.start : (clip.end - clip.start) / 2, whole());
      el.block.focus({ preventScroll: true, focusVisible: false });
      if (!inside) { drag.moved = true; follow(); }
    });
    // Do trecho de antes do arrasto: passar do limite e voltar devolve a outra ponta.
    function follow() {
      const { node, edge, grab, span, first, x, free } = drag;
      if (edge === 'pan') {
        const length = drag.home.to - drag.home.from;
        const by = (x - drag.x0) / el.bar.clientWidth * length;
        byHand = true;
        aim(V.placeView(drag.home.from - by, length, duration(), rate), true);
        return;
      }
      const seen = span || view;
      const at = timeAt(node, x, seen) - grab;
      const reach = Math.min(1.2 * rate, 9 / node.clientWidth * (seen.to - seen.from));
      const next = V.dragClip(first, edge, free ? at : V.snap(at, marks(), reach), duration(), rate);
      if (next.start !== clip.start || next.end !== clip.end) set(next, { commit: false });
      if (span) frameClip();
    }
    const trail = (e) => {
      if (drag?.id !== e.pointerId) return;
      drag.x = e.clientX;
      drag.free = e.altKey;
      if (!drag.moved && Math.abs(drag.x - drag.x0) < CLICK) return;
      drag.moved = true;
      follow();
    };
    // Segurando uma ponta ou o trecho na borda, a barra anda, mais depressa quanto mais fora.
    function creep(dt) {
      if (!drag?.moved || drag.span || drag.edge === 'pan') return;
      const box = el.bar.getBoundingClientRect();
      const out = drag.x < box.left + 20 ? drag.x - box.left - 20 : drag.x > box.right - 20 ? drag.x - box.right + 20 : 0;
      if (!out) return;
      const length = view.to - view.from;
      const next = V.placeView(view.from + Math.max(-1, Math.min(1, out / 60)) * length * 0.9 * dt, length, duration(), rate);
      if (next.from === view.from) return;
      aim(next, true);
      follow();
    }
    const drop = (e) => {
      if (drag?.id !== e.pointerId) return;
      const { edge, moved, span, x } = drag;
      drag = null;
      el.cut.classList.remove('is-pulling', 'is-dragging');
      if (edge === 'pan') { if (!moved) host.seek(Math.max(0, Math.min(duration() - 0.05, timeAt(el.bar, x, view)))); return; }
      // Um clique leva a música até ali, também fora do trecho; numa ponta, só a seleciona.
      if (!moved) {
        if (edge === 'move' && !span) host.seek(Math.min(clip.end - 0.05, timeAt(el.bar, x, view)));
        return;
      }
      set(clip, { from: near(edge) });
      settle(edge === 'move' ? 'start' : edge);
    };
    for (const node of [el.bar, el.map]) {
      node.addEventListener('pointermove', trail);
      node.addEventListener('pointerup', drop);
      node.addEventListener('pointercancel', drop);
    }
    el.bar.addEventListener('wheel', (e) => {
      if (!clip || working || drag || e.ctrlKey) return;
      e.preventDefault();
      const px = (v) => v * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 300 : 1);
      const aside = e.shiftKey ? px(e.deltaY || e.deltaX) : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? px(e.deltaX) : 0;
      if (aside) {
        const length = goal.to - goal.from;
        byHand = true;
        aim(V.placeView(goal.from + aside / el.bar.clientWidth * length, length, duration(), rate));
      } else zoom(Math.exp(Math.max(-240, Math.min(240, px(e.deltaY))) * 0.0022), timeAt(el.bar, e.clientX, goal));
    }, { passive: false });
    // Pelos botões, a ampliação gira em torno da última ponta mexida, se ela está à vista.
    let last = 'start';
    const pivot = () => (clip[last] >= goal.from && clip[last] <= goal.to ? clip[last] : (goal.from + goal.to) / 2);
    host.holdable($('clipIn'), () => zoom(0.7, pivot()));
    host.holdable($('clipOut'), () => zoom(1 / 0.7, pivot()));

    for (const [node, edge] of [[el.start, 'start'], [el.end, 'end'], [el.block, 'move']]) {
      const side = edge === 'end' ? 'end' : 'start';
      const step = edge === 'move' ? 1 : 0.1;
      node.addEventListener('focus', () => { last = side; if (!drag && clip) settle(side); });
      node.addEventListener('keydown', (e) => {
        if (working || drag || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === ' ') { e.preventDefault(); if (!e.repeat) el.play.click(); return; }
        if (e.key === '+' || e.key === '=' || e.key === '-') { e.preventDefault(); zoom(e.key === '-' ? 1 / 0.7 : 0.7, pivot()); return; }
        const value = clip[side], by = (e.shiftKey ? step / 10 : step) * rate;
        const to = {
          ArrowLeft: value - by, ArrowDown: value - by, ArrowRight: value + by, ArrowUp: value + by,
          PageDown: line(value, -1), PageUp: line(value, 1), Home: 0, End: duration(),
        }[e.key];
        if (to == null) return;
        e.preventDefault();
        e.stopPropagation();
        move(edge, to);
      });
    }
    for (const [name, edge] of [['Start', 'start'], ['End', 'end']]) {
      const act = (id, to) => host.holdable($(`clip${name}${id}`), () => { last = edge; move(edge, to(clip[edge])); });
      act('Less', (value) => value - 0.1 * rate);
      act('More', (value) => value + 0.1 * rate);
      act('Line', (value) => line(value, -1));
      act('Next', (value) => line(value, 1));
      $(`clip${name}Here`).addEventListener('click', () => here(edge));
      const field = el[`${edge}Text`];
      // Digitar o tempo: vale no Enter ou ao sair do campo; Esc desfaz.
      const reset = () => paint();
      const read = () => {
        if (field.value.trim() === host.timeText(clip[edge])) { reset(); return true; }
        const t = host.readTime(field.value);
        if (t == null) {
          field.setAttribute('aria-invalid', 'true');
          el[`${edge}Words`].textContent = `Digite o tempo como ${host.timeText(clip[edge])}`;
          return false;
        }
        last = edge;
        move(edge, t);
        return true;
      };
      field.addEventListener('focus', () => field.select());
      field.addEventListener('blur', () => { if (on && clip) read(); });
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); if (read()) field.select(); }
        // Um tempo não tem espaço nem letra: aqui também tocam e marcam.
        else if (e.key === ' ') { e.preventDefault(); if (!e.repeat) el.play.click(); }
        else if (e.key === 'Escape' && field.value !== host.timeText(clip[edge])) { e.preventDefault(); e.stopPropagation(); reset(); field.select(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          if (read()) move(edge, clip[edge] + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.01 : 0.1) * rate);
        }
      });
    }
    // Marca a ponta onde a música está. O começo não interrompe o que toca.
    function here(edge) {
      last = edge;
      set(V.markClip(clip, edge, host.time(), duration(), rate), { from: null });
      if (edge === 'end') host.seek(near('end'));
      settle(edge);
    }
    document.addEventListener('keydown', (e) => {
      if (!on || working || drag || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !/^[ab]$/i.test(e.key)) return;
      if (e.target !== el.startText && e.target !== el.endText && e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      e.preventDefault();
      here(e.key.toLowerCase() === 'a' ? 'start' : 'end');
    });
    for (const seconds of LENGTHS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn--preset';
      button.textContent = `${seconds} s`;
      button.dataset.seconds = String(seconds);
      button.addEventListener('click', () => fresh(() => set(V.fitClip(clip.start, clip.start + seconds * rate, duration(), rate))));
      el.lengths.append(button);
    }

    function look(value) {
      kind = value;
      for (const button of el.looks.children) button.setAttribute('aria-pressed', String(button.dataset.look === kind));
    }
    // A prévia passa de uma animação para a outra: o último quadro some por cima da nova.
    const VEIL_MS = 300;
    let veil = null;
    for (const button of el.looks.children) button.addEventListener('click', () => {
      const value = button.dataset.look;
      if (value !== kind) keepLast();
      look(value);
    });
    function keepLast() {
      if (window.Motion.reduced() || !el.preview.width) return;
      const last = document.createElement('canvas');
      last.width = el.preview.width;
      last.height = el.preview.height;
      last.getContext('2d').drawImage(el.preview, 0, 0);
      veil = { last, at: performance.now() };
    }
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
    el.preview.addEventListener('click', () => { if (clip && !working) el.play.click(); });
    el.back.addEventListener('click', () => host.onBack());

    /* ── gerar ── */
    function busy(value) {
      el.root.classList.toggle('is-working', value);
      el.make.textContent = value ? 'Cancelar' : 'Gerar vídeo';
      el.make.classList.toggle('btn--primary', !value);
      el.make.classList.toggle('btn--outline', value);
      el.progress.hidden = !value;
      progress(0);
      el.left.textContent = '';
      el.root.querySelectorAll('button, input').forEach((node) => { if (node !== el.make) node.disabled = value; });
      for (const node of [el.start, el.end, el.block]) { node.tabIndex = value ? -1 : 0; node.setAttribute('aria-disabled', String(value)); }
    }
    function progress(p) {
      el.progress.setAttribute('aria-valuenow', String(Math.round(p * 100)));
      el.progress.firstElementChild.style.scale = `${p} 1`;
    }
    function paintLeft(p, elapsed) {
      const left = V.timeLeft(elapsed, p);
      const text = `${Math.floor(p * 100)}%${left ? `, ${left > 1 ? 'faltam' : 'falta'} cerca de ${left} s` : ''}`;
      if (el.left.textContent !== text) el.left.textContent = text;
    }
    async function make() {
      if (working) { working.abort(); return; }
      const control = working = new AbortController();
      const { signal } = control;
      const wanted = timing();
      const name = host.fileName(host.heading().title);
      const seconds = V.span(clip, rate);
      host.pause();
      paint();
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
        const since = performance.now();
        const blob = await encode({
          canvas, sound, seconds, signal,
          draw: (t) => film.draw(t, wanted),
          onProgress: (p) => { progress(p); paintLeft(p, (performance.now() - since) / 1000); shown.setTransform(1, 0, 0, 1, 0, 0); shown.drawImage(canvas, 0, 0, el.preview.width, el.preview.height); },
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
      loading = Boolean(src);
      let failed = false;
      coverReady = readCover(src).catch(() => {
        if (coverOf !== src) return null;
        failed = true;
        if (on) say('O vídeo vai sair sem a capa: não deu para baixar a imagem.');
        return null;
      })
        .then((image) => {
          if (coverOf !== src) return;
          if (failed) coverOf = null; // na próxima vez tenta de novo
          cover = image;
          loading = false;
          if (!on) return;
          // Só a cena já desenhada serve de saída; antes disso o quadro é o da música anterior.
          if (!working && painted.scene === scene) keepLast();
          scene = makeScene(el.preview);
        });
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
      look(host.view() === 'column' ? 'line' : host.view());
      el.root.hidden = false;
      say();
      const length = before ? V.span(before, rate) : 0;
      const usable = length >= V.CLIP_MIN && length <= V.CLIP_MAX;
      scene = null;
      loadCover();
      scene = makeScene(el.preview);
      drag = null;
      last = 'start';
      set(usable ? { ...before } : firstClip());
      frameClip(true);
      shown = { ...clip };
      drift = { start: 0, end: 0 };
      gather();
      at0 = 0;
      el.play.focus({ preventScroll: true, focusVisible: false });
      able = await supported();
      if (!on) return;
      el.make.disabled = !able;
      if (!able) say('Este navegador não gera MP4 com som. Abra o VARISPEED no Chrome ou no Edge, no computador em que ele roda.');
    }
    /* Com keep, o painel some junto com a tela da letra: quem fecha esconde depois. */
    function close({ keep = false } = {}) {
      if (!on) return null;
      on = false;
      working?.abort();
      working = null;
      busy(false);
      drag = null;
      el.cut.classList.remove('is-pulling', 'is-dragging');
      waves = null;
      veil = null;
      scene = null;
      const hide = () => { if (!on) el.root.hidden = true; };
      if (!keep) hide();
      if (host.song() === song) host.setRegion(before, mark);
      return hide;
    }
    // Esc cancela a geração; parado, volta para a letra.
    function back() { if (working) working.abort(); else host.onBack(); }

    let at0 = 0;
    // A prévia usa o mesmo relógio da tela da letra; o arquivo conta quadros.
    const heard = Orbit.createClock();
    let painted = { key: '', scene: null };
    function frame() {
      if (!on || !scene || working || host.song() !== song) return;
      if (rate !== host.rate()) {
        rate = host.rate();
        set(V.fitClip(clip.start, clip.end, duration(), rate), { from: host.time() });
        gather();
        settle();
      }
      if (playing !== host.playing()) {
        playing = host.playing();
        el.play.textContent = playing ? 'Pausar' : 'Tocar trecho';
      }
      const time = drag?.moved && drag.edge !== 'pan' ? (drag.edge === 'end' ? clip.end - 0.05 : clip.start) : heard(host.time(), performance.now() / 1000, rate, host.playing());
      const at = Math.max(clip.start, Math.min(clip.end, time));
      const box = el.preview.getBoundingClientRect();
      const width = Math.min(WIDTH, Math.max(180, Math.round(box.width * Math.min(2, devicePixelRatio || 1))));
      if (el.preview.width !== width) { el.preview.width = width; el.preview.height = Math.round(width * HEIGHT / WIDTH); }
      // Parada, a cena é sempre igual: não há o que redesenhar.
      const { clip: part, ...rest } = timing();
      const key = JSON.stringify([at, part.start, part.end, width, rest, Boolean(host.track()?.done), document.fonts.status]);
      if (veil || painted.scene !== scene || painted.key !== key) {
        scene.draw((at - clip.start) / rate, timing());
        painted = { key: veil ? '' : key, scene };
      }
      paintVeil();
      const now = performance.now(), dt = at0 ? Math.min(0.05, (now - at0) / 1000) : 0;
      at0 = now;
      creep(dt);
      glide(dt);
      drawBar();
      el.now.style.left = `${share(time) * 100}%`;
      el.now.classList.toggle('is-away', time < view.from || time > view.to);
      const clock = [(at - clip.start) / rate, V.span(clip, rate)].map((t) => t.toFixed(1).replace('.', ',')).join(' de ');
      if (el.clock.textContent !== `${clock} s`) el.clock.textContent = `${clock} s`;
    }
    new ResizeObserver(() => { if (on) gather(); }).observe(el.wave);

    // O ajuste do tempo da letra muda a cena.
    function refresh() {
      if (!on || working) return;
      scene = makeScene(el.preview);
      paint();
      gather();
    }

    // Mudou só o tempo da letra: a cena e a onda são as mesmas, as linhas andam.
    function shifted() {
      if (!on || working) return;
      paint();
      if (waves) { waves.lines = lines(); drawn = ''; }
    }

    // Trocar a letra ou a música no meio da geração jogaria o vídeo fora.
    function refuse(what = 'a letra') {
      if (working) say(`O vídeo está sendo gerado. Cancele antes de trocar ${what}.`);
      return Boolean(working);
    }

    return { open, close, back, frame, refresh, shifted, refuse, get busy() { return Boolean(working); } };
  }

  return { create, canEncodeSound, encodeSound };
})();
