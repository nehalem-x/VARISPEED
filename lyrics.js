/* ═════════════════════════════════════════════════════════
   VARISPEED — tela de letras
   A letra acompanha a posição no áudio original, então segue a música em
   qualquer velocidade. A busca no LRCLIB só acontece com um clique e passa
   pelo servidor local. As contas ficam em lyrics-model.js.

   Movimento: a rolagem é a nativa. Quando a linha muda, a posição de rolagem vai
   direto para o lugar certo e cada linha recebe um deslocamento que a mantém onde
   estava; uma mola por linha leva esse deslocamento a zero, em cascata. Roda,
   toque e teclado continuam funcionando por cima.
   ═════════════════════════════════════════════════════════ */
window.LyricsView = (() => {
  'use strict';

  const Model = window.LyricsModel;
  const Motion = window.Motion;
  const Orbit = window.LyricsOrbit;
  const Mural = window.LyricsMural;
  const $ = (id) => document.getElementById(id);
  const { LEAD } = Model;       // a cor começa a mudar um pouco antes da voz
  const FREE_MS = 4000;         // quem rolou a letra tem este tempo para ler
  const IDLE_MS = 3000;
  const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
  const LINE_FORCE = 4;         // a animação do app foi feita para texto miúdo
  const OFFSET_STEP = 0.25;
  const OFFSET_MAX = 60;

  /* ── guardar ──
     Uma letra por música, num banco próprio: não pesa na Biblioteca nem depende
     de a música estar nela. */
  const store = (() => {
    let opening = null;
    const open = () => {
      if (opening) return opening;
      const attempt = new Promise((resolve, reject) => {
        const request = indexedDB.open('varispeed-lyrics', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('lyrics', { keyPath: 'key' });
        request.onsuccess = () => {
          request.result.onclose = () => { opening = null; };
          resolve(request.result);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Armazenamento bloqueado'));
      });
      opening = attempt;
      attempt.catch(() => { if (opening === attempt) opening = null; });
      return attempt;
    };
    const run = async (mode, action) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('lyrics', mode);
        const request = action(tx.objectStore('lyrics'));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    };
    return {
      get: (key) => run('readonly', (s) => s.get(key)),
      put: (record) => run('readwrite', (s) => s.put(record)),
      remove: (key) => run('readwrite', (s) => s.delete(key)),
    };
  })();

  /* ── fundo ──
     A capa vira uma mancha de cor borrada uma vez só. Quatro cópias dela giram e
     passeiam numa tela pequena, e duas ondas entortam o conjunto, que escorre como
     líquido. O CSS amplia essa tela: o desenho custa pouco e o navegador move uma
     camada em vez de várias. */
  const BLOB = 160;
  const ART_MS = 32;
  const WAVE = 20;              // sobra em volta do desenho, para a onda não mostrar a borda
  function paintBlob(image) {
    const flat = document.createElement('canvas');
    flat.width = flat.height = BLOB;
    const c = flat.getContext('2d');
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const side = Math.min(width, height);
    const crop = [(width - side) / 2, (height - side) / 2, side, side];
    if ('filter' in c) {
      c.filter = 'blur(16px) saturate(1.7)';
      c.drawImage(image, ...crop, -24, -24, BLOB + 48, BLOB + 48);
    } else {
      // Sem filtro no canvas, diminuir e ampliar borra do mesmo jeito.
      const small = document.createElement('canvas');
      small.width = small.height = 6;
      small.getContext('2d').drawImage(image, ...crop, 0, 0, 6, 6);
      c.imageSmoothingQuality = 'high';
      c.drawImage(small, 0, 0, BLOB, BLOB);
    }
    // A mesma mancha, redonda e sumindo na borda, para passar por cima.
    const round = document.createElement('canvas');
    round.width = round.height = BLOB;
    const r = round.getContext('2d');
    const fade = r.createRadialGradient(BLOB / 2, BLOB / 2, BLOB * 0.1, BLOB / 2, BLOB / 2, BLOB / 2);
    fade.addColorStop(0, '#000');
    fade.addColorStop(1, 'transparent');
    r.fillStyle = fade;
    r.fillRect(0, 0, BLOB, BLOB);
    r.globalCompositeOperation = 'source-in';
    r.drawImage(flat, 0, 0);
    return { flat, round };
  }

  function createArt(canvas) {
    const screen = canvas.getContext('2d');
    const w = canvas.width + WAVE * 2, h = canvas.height + WAVE * 2;
    const wide = Math.max(w, h);
    const layer = () => Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d');
    const c = layer(), bent = layer();
    let blobs = [];       // a capa atual por último; as antigas somem embaixo dela
    let drawn = 0;
    let turn = 40;        // segundos de giro, para começar com as cores já espalhadas
    const spin = (image, x, y, size, angle) => {
      c.setTransform(1, 0, 0, 1, x, y);
      c.rotate(angle);
      c.drawImage(image, -size / 2, -size / 2, size, size);
    };
    // Cada fileira anda de lado e cada coluna sobe ou desce, em ondas de tamanhos diferentes.
    function bend(t) {
      for (let y = 0; y < h; y++) {
        const dx = WAVE * (0.6 * Math.sin(y / 21 + t * 0.9) + 0.4 * Math.sin(y / 13 - t * 0.6));
        bent.drawImage(c.canvas, 0, y, w, 1, dx, y, w, 1);
      }
      for (let x = 0; x < canvas.width; x++) {
        const dy = WAVE * (0.6 * Math.sin(x / 27 - t * 0.7) + 0.4 * Math.sin(x / 17 + t * 0.5));
        screen.drawImage(bent.canvas, x + WAVE, 0, 1, h, x, dy - WAVE, 1, h);
      }
    }
    function draw(ts, still, lean) {
      const dt = drawn ? Math.min(0.25, (ts - drawn) / 1000) : 0;
      if (drawn && ts - drawn < ART_MS) return;
      drawn = ts;
      if (!still) turn += dt;
      for (const blob of blobs) blob.alpha = still ? (blob.leaving ? 0 : 1) : Math.max(0, Math.min(1, blob.alpha + (blob.leaving ? -dt : dt) / 1.2));
      blobs = blobs.filter((blob) => !blob.leaving || blob.alpha > 0);
      paint(turn, lean);
    }
    // O fundo num instante. O vídeo da letra pede cada quadro por aqui. lean é a câmera da
    // linha única: longe, o fundo anda para o lado contrário das letras.
    function paint(t, lean = { yaw: 0, pitch: 0 }) {
      const sx = lean.yaw * wide / 220, sy = lean.pitch * wide / -220;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.fillStyle = '#000';
      c.fillRect(0, 0, w, h);
      for (const blob of blobs) {
        c.globalAlpha = blob.alpha;
        const a = t * Math.PI * 2;
        spin(blob.flat, sx + w / 2, sy + h / 2, wide * 1.5, a / 48);
        spin(blob.round, sx + w * (0.7 + 0.24 * Math.sin(a / 19)), sy + h * (0.36 + 0.28 * Math.cos(a / 15)), wide * 0.9, -a / 26);
        spin(blob.round, sx + w * (0.28 + 0.24 * Math.cos(a / 17)), sy + h * (0.68 + 0.28 * Math.sin(a / 21)), wide * 0.9, a / 31);
        spin(blob.round, sx + w * (0.5 + 0.34 * Math.sin(a / 23 + 2)), sy + h * (0.5 + 0.34 * Math.cos(a / 18 + 1)), wide * 0.6, -a / 22);
      }
      // Branco sobre a capa mais clara ainda precisa de contraste.
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.fillStyle = 'rgb(0 0 0 / 0.58)';
      c.fillRect(0, 0, w, h);
      bend(t);
    }
    return {
      draw,
      paint,
      set(image, alpha = 0) {
        blobs.forEach((blob) => { blob.leaving = true; });
        if (image) blobs.push({ ...paintBlob(image), alpha });
        drawn = 0;
      },
    };
  }

  async function searchOnline(query, signal) {
    let response;
    try {
      response = await fetch('/api/lyrics/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query), signal,
      });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw new Error('O servidor do VARISPEED não respondeu. Abra o app de novo e repita a busca.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'A busca não funcionou. Tente de novo.');
    return Array.isArray(data?.results) ? data.results : [];
  }

  // LRC antigo costuma vir em Windows-1252.
  async function readText(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (_) { return new TextDecoder('windows-1252').decode(bytes); }
  }

  /* host: song() → { name, title, byline, duration, thumbnail } | null,
           time(), duration(), rate(), playing(), seek(t), view(), setView(v), views [[id, nome]], onOpen(), onClose() */
  function create(host) {
    const el = {
      root: $('lyrics'), art: $('lyricsArt'), mural: $('lyricsMural'), cover: $('lyricsCover'), coverImage: $('lyricsCoverImage'),
      title: $('lyricsTitle'), artist: $('lyricsArtist'), text: $('lyricsText'),
      line: $('lyricsLine'), lineText: $('lyricsLineText'), stage: $('lyricsStage'), view: $('lyricsView'), said: $('lyricsSaid'), saidText: $('lyricsSaidText'), tools: $('lyricsTools'), controls: $('lyrics').querySelector('.lyrics__controls'),
      earlier: $('lyricsEarlier'), later: $('lyricsLater'), offset: $('lyricsOffset'), change: $('lyricsChange'),
      exit: $('lyricsExit'), form: $('lyricsForm'), formTitle: $('lyricsFormTitle'),
      askTitle: $('lyricsAskTitle'), askArtist: $('lyricsAskArtist'), search: $('lyricsSearch'), open: $('lyricsOpenFile'),
      back: $('lyricsBack'), remove: $('lyricsRemove'), file: $('lyricsFile'), message: $('lyricsMessage'),
      busy: $('lyricsBusy'), results: $('lyricsResults'), makeVideo: $('lyricsMakeVideo'),
    };
    const dots = window.Dots.mount(el.busy);
    const art = createArt(el.art);
    const reduced = () => window.Motion.reduced();
    const playButton = () => $('lPlay');

    let isOpen = false;
    let song = null;          // { key, guess, ... } da música carregada
    let record = null;        // letra guardada: { key, text, offset, title, artist }
    let list = [];            // linhas da tela, de Model.rows
    let nodes = [];           // { el, dots, top, d, v, goal, release }
    let synced = false;
    let active = -1;
    let following = true;
    let freeTimer = 0;
    let idleTimer = 0;
    let raf = 0;
    let lastFrame = 0;
    let searching = null;
    let loadToken = 0;
    let focusBack = null;
    const background = new Map();

    /* ── linhas ── */
    function build() {
      el.text.textContent = '';
      settling.clear();
      active = -1;
      following = true;
      clearTimeout(freeTimer);
      delete el.root.dataset.free;
      clearLine();
      unlight();
      const parsed = record ? Model.parse(record.text) : { synced: false, lines: [] };
      synced = parsed.synced;
      list = synced ? Model.rows(parsed.lines) : parsed.lines;
      nodes = list.map((row, i) => {
        const node = document.createElement(row.gap ? 'div' : synced ? 'button' : 'p');
        node.className = row.gap ? 'lyrics__row lyrics__row--gap' : 'lyrics__row';
        const inner = document.createElement('span');
        let words;
        if (row.gap) {
          node.setAttribute('aria-hidden', 'true');
          inner.append(...[0, 1, 2].map(() => document.createElement('i')));
        } else {
          if (row.words) {
            const { out, pieces } = markWords(row);
            inner.append(...out);
            words = row.words.map((word, j) => ({ ...word, el: pieces[j] }));
            node.classList.add('has-words');
            // Letra por letra, a leitura em voz alta soletraria a palavra.
            if (pieces.some((piece) => piece.dataset.held)) node.setAttribute('aria-label', row.text);
          } else if (synced && i === list.length - 1) inner.append(...splitWords(row.text));
          else inner.textContent = row.text;
          if (synced) { node.type = 'button'; node.tabIndex = -1; node.dataset.row = String(i); }
        }
        node.append(inner);
        el.text.append(node);
        return { el: node, inner, ...(row.gap ? { dots: Array.from(inner.children), rings: addRings(node) } : {}),
          ...(words ? { words } : {}), top: 0, d: 0, v: 0, goal: 0, release: 0 };
      });
      el.root.dataset.timed = synced ? 'yes' : 'no';
      el.text.scrollTop = 0;
      mark();
    }

    const anchor = () => parseFloat(getComputedStyle(el.text).paddingTop) || 0;
    const measure = () => { for (const n of nodes) n.top = n.el.offsetTop; };

    // Classe e distância de cada linha até a atual; o CSS cuida da cor e do foco.
    function mark() {
      nodes.forEach((n, i) => {
        const far = active < 0 ? i + 1 : Math.abs(i - active);
        n.el.classList.toggle('is-on', i === active);
        n.el.classList.toggle('is-past', i < active);
        n.el.classList.toggle('is-near', far < 10);
        n.el.style.setProperty('--far', String(Math.min(far, 6)));
        if (synced && !n.dots) {
          if (i === active) n.el.setAttribute('aria-current', 'true'); else n.el.removeAttribute('aria-current');
        }
      });
      if (!synced || el.text.contains(document.activeElement)) return;
      const stop = nodes[active] && !nodes[active].dots ? active : nodes.findIndex((n, i) => i > active && !n.dots);
      roving(stop < 0 ? nodes.findIndex((n) => !n.dots) : stop);
    }
    function roving(i) {
      nodes.forEach((n, j) => { if (!n.dots) n.el.tabIndex = j === i ? 0 : -1; });
    }

    const target = () => {
      if (active < 0) return 0;
      return Math.max(0, nodes[active].top - anchor());
    };

    /* Muda a linha atual (ou só volta a acompanhar) sem que nada salte: mede antes,
       troca, mede depois e entrega a diferença para as molas. */
    function moveTo(next, { cascade = true } = {}) {
      const height = el.text.clientHeight;
      const from = el.text.scrollTop;
      measure();
      const before = nodes.map((n) => n.top - from);
      active = next;
      mark();
      measure();
      if (following) el.text.scrollTop = target();
      const to = el.text.scrollTop;
      const now = performance.now() / 1000;
      const still = reduced();
      nodes.forEach((n, i) => {
        const after = n.top - to;
        const shift = before[i] - after;
        const seen = Math.min(before[i] + n.d, after) < height + 80 && Math.max(before[i] + n.d, after) > -height * 0.5;
        if (still || !seen) { settle(n); return; }
        // Num salto grande, a linha vem de no máximo uma tela de distância.
        const d = Math.max(-height, Math.min(height, n.d + shift));
        const wait = cascade ? now + Model.rowDelay(i, next) : now;
        n.release = n.goal && n.release > now ? Math.min(n.release, wait) : wait;
        n.goal += d - n.d;
        n.d = d;
        place(n);
      });
    }
    const place = (n) => { n.el.style.transform = n.d ? `translate3d(0, ${n.d.toFixed(2)}px, 0)` : ''; };
    function settle(n) {
      if (!n.d && !n.goal) return;
      n.d = n.v = n.goal = 0;
      place(n);
    }

    function step(now, dt) {
      for (const n of nodes) {
        if (!n.d && !n.goal && !n.v) continue;
        if (n.goal && now >= n.release) n.goal = 0;
        const s = Model.springStep(n.d - n.goal, n.v, dt);
        n.d = s.d + n.goal;
        n.v = s.v;
        if (!n.goal && Math.abs(n.d) < 0.05 && Math.abs(n.v) < 1) { n.d = 0; n.v = 0; }
        place(n);
      }
    }

    const clock = () => host.time() + (record?.offset || 0);
    /* ── linhas em volta dos três pontos ──
       A música é lida aos poucos, um pedaço por quadro, só se a letra tem trecho sem voz. */
    let rhythm = null;        // { buffer, track }
    let waiting = false;      // a posição atual ainda não foi lida
    let ribbon = null;        // Orbit.createView do trecho na tela
    function listen(seconds = 1.5) {
      const buffer = host.buffer();
      if (!synced || !buffer || !list.some((row) => row.gap)) return null;
      if (rhythm?.buffer !== buffer) {
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
        rhythm = { buffer, track: Orbit.createTrack({ length: buffer.length, sampleRate: buffer.sampleRate, channels }) };
      }
      if (!rhythm.track.done) rhythm.track.work(seconds);
      return rhythm.track;
    }
    function addRings(node) {
      const rings = document.createElement('canvas');
      rings.className = 'lyrics__rings';
      node.prepend(rings);
      return rings;
    }
    function paintRings(n, row, now) {
      if (reduced()) return;
      ribbon ??= Orbit.createView();
      waiting = false;
      const { sound, show } = ribbon(now, { heard: host.time(), rate: host.rate(), playing: host.playing(), offset: record?.offset || 0, row }, (time) => {
        const found = rhythm?.track.at(time) || null;
        waiting = !found;
        return found;
      });
      const box = { w: n.rings.clientWidth, h: n.rings.clientHeight };
      const dpr = Math.min(2, devicePixelRatio || 1);
      const width = Math.round(box.w * dpr), height = Math.round(box.h * dpr);
      if (!width || !height) return;
      if (n.rings.width !== width || n.rings.height !== height) { n.rings.width = width; n.rings.height = height; }
      const c = n.rings.getContext('2d');
      c.clearRect(0, 0, width, height);
      Orbit.draw(c, width / 2, height / 2, width / 2 / Orbit.REACH.x, sound, show);
    }

    /* ── palavra por palavra ──
       A frase fica apagada e acende da esquerda para a direita, no tempo da voz. Cada
       palavra leva um degradê próprio, e só a posição dele muda. */
    const LEAVE_MS = 360;
    const BLEND = 0.22;       // segundos para a luz chegar ao lugar novo depois de um salto
    const voice = Orbit.createClock();
    let voiced = { now: -1, time: 0 };
    function voiceAt(now) {
      if (voiced.now !== now) voiced = { now, time: voice(host.time(), now, host.rate(), host.playing()) };
      return voiced.time + (record?.offset || 0);
    }
    function markWords(row) {
      const out = [];
      const pieces = [];
      // Árabe, hebraico e outras escritas ligadas ficam como texto corrido: em caixas, as
      // letras se separam e a ordem da frase muda.
      const whole = Model.joined(row.text.slice(0, row.words[row.words.length - 1].to));
      let at = 0;
      for (const word of row.words) {
        const { from, to } = word;
        const held = word.held && !whole;
        const piece = document.createElement('span');
        const text = row.text.slice(from, to);
        // Na palavra prolongada cada letra se mexe, então cada uma é uma caixa.
        if (held) piece.append(...Model.linePieces(text).groups.flat().map(letterBox));
        else { piece.className = 'lyrics__word'; piece.textContent = text; }
        if (RTL.test(text)) piece.classList.add('is-rtl');
        const between = row.text.slice(at, from);
        const before = pieces[pieces.length - 1];
        // Sem espaço no meio, a linha não pode quebrar entre a palavra e o que está colado nela.
        if (before && !between && !Model.linePieces(before.textContent + text).tight && (held || before.dataset.held)) {
          let run = before.parentElement;
          if (!run) { run = document.createElement('span'); run.className = 'lyrics__run'; out[out.lastIndexOf(before)] = run; run.append(before); }
          run.append(piece);
        } else out.push(between, piece);
        if (held) piece.dataset.held = Model.linePieces(text).tight ? 'loose' : 'word';
        pieces.push(piece);
        at = to;
      }
      // A tradução que vem embaixo não tem tempo: fica legível, sem disputar com a voz.
      const under = row.text.indexOf('\n', at);
      out.push(under < 0 ? row.text.slice(at) : row.text.slice(at, under));
      if (under >= 0) {
        const rest = document.createElement('span');
        rest.className = 'lyrics__under';
        rest.textContent = row.text.slice(under);
        out.push(rest);
      }
      return { out, pieces };
    }
    function letterBox(char) {
      const box = document.createElement('span');
      box.className = 'lyrics__word';
      box.textContent = char;
      rise(box);
      return box;
    }
    // O brilho é uma cópia da letra com a sombra pronta: só a opacidade dela anda.
    function rise(box) {
      box.classList.add('lyrics__letter');
      box.dataset.char = box.textContent;
    }
    /* A luz atravessa a palavra inteira: cada letra recebe a posição dela contada da
       própria borda, em em, que não muda com a janela. */
    const EDGE = 0.6;         // largura da borda da luz, a mesma do CSS
    const PAD = 0.35;
    function sweep(boxes, size, pad = 0) {
      let width = 0;
      const own = boxes.map((el) => {
        const x = width;
        width += el.offsetWidth / size - pad * 2;
        return { el, x };
      });
      return { own, width, put: (lit) => own.forEach(({ el: box, x }) => box.style.setProperty('--at', `${(lit * (width + EDGE + PAD) - x + PAD).toFixed(3)}em`)) };
    }
    // Uma peça por letra da palavra prolongada, para tell(). Sem movimento, ela não sobe.
    const swells = ({ t, end, held }, { own, width }) => own.map(({ el: box, x }) => ({
      t, end, held, still: 0, at: (word, time) => Model.swell(word, x / (width + EDGE), time), put: (up) => box.style.setProperty('--up', up),
    }));
    // pieces: { t, end, put(valor), at(peça, tempo) }. Sem at, o valor é a luz da palavra.
    function tell(of, pieces, now) {
      const time = voiceAt(now);
      const goal = pieces.map((piece) => (reduced() ? piece.still ?? Number(time >= piece.t) : (piece.at || Model.sung)(piece, time)));
      const offset = record?.offset || 0;
      // Quem ficou sem acender por um tempo recomeça no lugar certo.
      if (!of.told || now - of.told.now > 0.25) {
        // A letra erguida parte de onde está na tela, ou do lugar dela se acabou de aparecer.
        const lit = goal.map((value, i) => (pieces[i].still === 0 && !reduced() ? pieces[i].lit ?? 0 : value));
        of.told = { time, now, offset, lit, from: lit.some((value, i) => value !== goal[i]) ? lit : null, since: now };
      }
      const { told } = of;
      // Buscar outro ponto da mesma linha, ou ajustar o tempo da letra, leva a luz até lá aos poucos.
      const jumped = offset !== told.offset || Math.abs(time - told.time) > 0.1 + 3 * host.rate() * Math.min(0.1, now - told.now);
      if (jumped && !reduced()) { told.from = told.lit; told.since = now; }
      const k = told.from ? Math.min(1, (now - told.since) / BLEND) : 1;
      if (k === 1) told.from = null;
      const ease = k * k * (3 - 2 * k);
      told.lit = told.from ? goal.map((value, i) => told.from[i] + (value - told.from[i]) * ease) : goal;
      told.time = time;
      told.offset = offset;
      told.now = now;
      pieces.forEach((piece, i) => {
        const lit = Math.round(told.lit[i] * 1000) / 1000;
        if (piece.lit === lit) return;
        piece.lit = lit;
        piece.put(lit);
      });
    }
    function wordPieces(n) {
      const size = parseFloat(getComputedStyle(n.inner).fontSize) || 1;
      const rising = [];
      n.pieces = n.words.map((word) => {
        if (!word.el.dataset.held) return { ...word, put: (lit) => word.el.style.setProperty('--at', `calc(var(--pad) + ${lit} * (100% - var(--pad) + var(--edge)))`) };
        const light = sweep(Array.from(word.el.children), size, PAD);
        rising.push(...swells(word, light));
        return { ...word, put: light.put };
      });
      // Contadas à parte: a linha que sai termina de assentar as letras.
      if (rising.length) n.rising = { pieces: rising };
    }
    // A linha que sai volta ao tom das outras sem que a parte apagada salte.
    function leaveWords(n) {
      if (!n?.words) return;
      clearTimeout(n.leaving);
      n.el.classList.add('is-leaving');
      n.leaving = setTimeout(() => n.el.classList.remove('is-leaving'), LEAVE_MS);
    }
    function tellRow(n, now) {
      if (!n?.words) return;
      if (!n.pieces) wordPieces(n);
      tell(n, n.pieces, now);
      if (n.rising) settling.add(n.rising);
    }
    const settling = new Set(); // as linhas com letras erguidas, contando as que saíram
    function paintRising(now) {
      const current = nodes[active]?.rising;
      for (const row of settling) {
        tell(row, row.pieces, now);
        if (row !== current && !row.told.from && row.pieces.every((piece) => !piece.lit)) settling.delete(row);
      }
    }

    function paintGap(n, row, now) {
      if (!n?.dots) return;
      paintRings(n, row, now);
      const fill = Model.gapFill(row, clock());
      n.dots.forEach((dot, i) => { dot.style.opacity = (0.25 + 0.75 * fill[i]).toFixed(3); });
      const breath = reduced() ? 1 : 1 + 0.07 * Math.sin(now * 1.6);
      n.inner.style.scale = breath.toFixed(4);
    }

    function frame(ts) {
      raf = requestAnimationFrame(frame);
      const now = ts / 1000;
      const dt = Math.min(0.05, Math.max(0, now - lastFrame));
      lastFrame = now;
      art.draw(ts, reduced(), leaning(now, dt));
      // Com pressa, a leitura anda mais por quadro.
      listen(waiting || el.root.dataset.mode === 'clip' ? 6 : 1.5);
      if (el.root.dataset.mode === 'clip') { video.frame(); return; }
      if (!synced || !nodes.length || el.root.dataset.mode !== 'text') return;
      if (moving !== wantsMoving()) layout(); // a preferência de movimento pode mudar com a letra aberta
      if (lineView()) {
        if (moving) paintMoving(now); else paintLine(now);
        paintDepth(now, dt);
        paintFinale(now);
        return;
      }
      const next = Model.cueRow(list, clock() + LEAD * host.rate(), host.rate());
      if (next !== active) {
        const left = nodes[active];
        // Sai do respiro pelo CSS: os pontos encolhem e somem.
        if (left?.dots) { left.inner.style.scale = ''; }
        ribbon = null;
        leaveWords(left);
        clearTimeout(nodes[next]?.leaving);
        nodes[next]?.el.classList.remove('is-leaving');
        tellRow(nodes[next], now);
        moveTo(next, { cascade: next === active + 1 });
      }
      step(performance.now() / 1000, dt);
      paintGap(nodes[active], list[active], now);
      tellRow(nodes[active], now);
      paintRising(now);
      paintFinale(now);
    }

    /* ── desfecho ──
       Depois da última palavra, a linha fica acesa até a música acabar: uma luz
       passa por ela de tempos em tempos. Na coluna, as outras linhas se apagam. */
    const FADE_MS = 700;
    let lit = null;
    let fading = null;        // termina de apagar a linha que saiu do desfecho
    function unlight(soft) {
      fading?.();
      if (!lit) return;
      const { el: node, inner } = lit;
      lit = null;
      delete el.root.dataset.final;
      let timer = 0;
      fading = () => {
        clearTimeout(timer);
        fading = null;
        node.classList.remove('is-final', 'is-fading');
      };
      if (!soft || reduced()) { fading(); return; }
      // Tudo volta ao normal a partir de onde a luz estava.
      const pieces = Array.from(node.querySelectorAll('[data-glow]'), (piece) => {
        const style = getComputedStyle(piece);
        const { color, opacity, translate, textShadow } = style;
        const tone = piece.classList.contains('lyrics__word') ? { '--tone': style.getPropertyValue('--tone') } : { color };
        return { piece, now: inner ? { ...tone, textShadow } : { opacity, translate }, glow: getComputedStyle(piece, '::after').opacity };
      });
      node.classList.replace('is-final', 'is-fading');
      const options = { duration: FADE_MS, easing: 'cubic-bezier(0.45, 0.05, 0.55, 0.95)' };
      for (const { piece, now, glow } of pieces) {
        piece.animate([now, inner ? { ...('--tone' in now ? { '--tone': '1' } : { color: '#fff' }), textShadow: '0 0 0.12em rgb(255 255 255 / 0), 0 0 0.45em rgb(255 255 255 / 0)' } : { opacity: 1 }], options);
        if (!inner) piece.animate({ opacity: [glow, 0] }, { ...options, pseudoElement: '::after' });
      }
      timer = setTimeout(fading, FADE_MS + 40);
    }
    // Na coluna a luz anda por palavra. A última linha já nasce dividida: dividir na hora
    // de acender moveria as letras uma fração de pixel.
    function splitWords(text) {
      return text.split('\n').flatMap((part, i) => [i ? '\n' : '', ...Model.linePieces(part).groups.flatMap((group) => {
        const piece = document.createElement('span');
        piece.textContent = group.join('').trim();
        return [piece, group[group.length - 1] === ' ' ? ' ' : ''];
      })]);
    }
    function light(node, inner) {
      const words = inner && nodes[nodes.length - 1].words;
      const pieces = words ? words.map((word) => word.el) : inner ? Array.from(inner.children) : Array.from(node.querySelectorAll('.eph:not(.eph--space)'));
      pieces.forEach((whole, i) => {
        for (const piece of whole.dataset.held ? whole.children : [whole]) {
          piece.dataset.glow = piece.textContent;
          piece.style.setProperty('--glow-at', `${Math.round(i * Math.min(inner ? 190 : 70, 2400 / pieces.length))}ms`);
        }
      });
      void node.offsetWidth;
      node.classList.add('is-final');
      el.root.dataset.final = '1';
      lit = { el: node, inner };
    }
    function paintFinale(now) {
      const last = list.length - 1;
      const { layer } = shown;
      const node = moving ? null : lineView() ? (shown.row === last && !shown.out && now >= layer.ready ? layer.el : null)
        : active === last ? nodes[last].el : null;
      const on = node && clock() >= Model.finaleAt(list, host.duration() + (record?.offset || 0), host.rate());
      if (lit && lit.el !== (on ? node : null)) unlight(true);
      if (on && !lit && !fading) light(node, lineView() ? null : nodes[last].inner);
    }

    /* ── uma linha por vez ──
       Cada linha é uma camada própria no centro da tela e entra com a animação de
       texto do app (Motion.status). A que sai se dissolve na camada dela. */
    const lineView = () => el.root.dataset.view === 'line';
    let deep = false;           // a linha com profundidade
    const SWAP_MS = 260;        // de uma linha para a outra, plana ou com profundidade
    const JUMP_MS = 120;        // num salto, a linha antiga sai do caminho logo
    const LIT_OUT_MS = 420;
    let shown = { row: -1, out: false, layer: null };
    let heard = { time: -1, at: 0 };
    function clearLine() {
      clearTimeout(shown.layer?.timer);
      layers.clear();
      straighten();
      el.stage.textContent = '';
      el.lineText.textContent = '';
      shown = { row: -1, out: false, layer: null };
    }
    // still: apaga no lugar, sem se desfazer nem passar pela câmera.
    function leaveLine(ms, still = false) {
      const { layer } = shown;
      shown.out = true;
      if (!layer) return;
      const shining = lit?.el === layer.el;
      if (!still) layer.gone = { at: performance.now() / 1000, ms: shining ? LIT_OUT_MS : ms };
      // Acesa, a linha some inteira, com a luz junto.
      if ((shining || still) && !reduced()) {
        const fade = shining ? LIT_OUT_MS : ms;
        if (shining) { lit = null; delete el.root.dataset.final; }
        // Letra por letra: opacidade na linha inteira achataria a profundidade de uma vez.
        for (const part of layer.el.querySelectorAll('.eph, .lyrics__shade')) part.animate({ opacity: 0 }, { duration: fade, easing: 'cubic-bezier(0.45, 0.05, 0.55, 0.95)', fill: 'forwards' });
        layer.timer = setTimeout(() => layer.el.remove(), fade);
        return;
      }
      unlight();
      if (layer.dots) {
        layer.inner.style.scale = '';
        layer.el.classList.remove('is-on');
        clearTimeout(layer.timer);
        layer.timer = setTimeout(() => layer.el.remove(), 260);
        return;
      }
      for (const phrase of layer.el.children) {
        const count = phrase.querySelectorAll('.eph').length;
        Motion.dissolve(phrase, { dissolve: ms * 0.6, outStep: ms * 0.35 / count, onDone: () => layer.el.remove() });
      }
    }
    // Pausar enquanto a linha sai, ou voltar um pouco, a traz de volta sem repetir a entrada.
    function keepLine() {
      const { layer } = shown;
      if (!layer?.el.isConnected || stale()) { showLine(shown.row, stale()); return; }
      shown.out = false;
      clearTimeout(layer.timer);
      // Volta de onde estiver, com a velocidade que tinha.
      if (layer.gone && layer.pose) for (const part of Object.values(layer.pose)) part.left = { d: part.now, v: part.speed };
      layer.gone = null;
      if (layer.dots) layer.el.classList.add('is-on');
      else for (const phrase of layer.el.children) Motion.recall(phrase);
    }
    // Aqui todas as letras são caixas.
    function glyphPieces(phrase, groups, words, start) {
      const boxes = Array.from(phrase.querySelectorAll('.eph'));
      const size = parseFloat(getComputedStyle(phrase).fontSize) || 1;
      return Model.wordGlyphs(groups, words, start).flatMap(({ t, end, held, glyphs }) => {
        const own = glyphs.map((i) => boxes[i]);
        const light = sweep(own, size);
        const rtl = RTL.test(own.map((box) => box.textContent).join(''));
        for (const box of own) { box.classList.add('lyrics__word'); if (rtl) box.classList.add('is-rtl'); if (held) rise(box); }
        return [{ t, end, put: light.put }, ...(held ? swells({ t, end, held }, light) : [])];
      });
    }
    // A animação escolhida mudou depois que a linha entrou.
    // Com o tamanho mudando sem parar, uma troca termina antes de a outra começar.
    const stale = () => Boolean(shown.layer) && !shown.layer.dots && (shown.layer.deep !== deep
      || (shown.layer.size !== host.size() && performance.now() / 1000 - shown.layer.born > SWAP_MS / 1000));
    // A frase fica no tamanho pedido, ou no maior que couber na tela.
    function fitLine(layer) {
      const { offsetWidth: wide, offsetHeight: tall } = el.stage;
      if (!layer.base || !wide) return;
      const widest = Math.min(wide, 1480) * (layer.deep ? 0.88 : 0.97); // 1480 px é o máximo da frase no CSS
      const fits = () => layer.el.offsetHeight <= tall * 0.86
        && Array.from(layer.el.querySelectorAll('.eph-word')).every((word) => word.offsetWidth <= widest);
      let fit = layer.base * layer.size;
      layer.el.style.setProperty('--fit', fit.toFixed(3));
      for (let n = 0; n < 16 && !fits(); n++) layer.el.style.setProperty('--fit', (fit *= 0.92).toFixed(3));
    }
    // Sem profundidade e com a câmera já reta, a linha volta a ser texto comum.
    function straighten() {
      if (!deep && presence < STRAIGHT && ![...layers].some((layer) => layer.deep && layer.el.isConnected)) el.stage.style.transform = '';
    }
    /* swap: a linha dá lugar a ela mesma com a outra animação. Ela já estava lida, então
       só aparece no lugar, sem repetir a entrada. */
    function showLine(row, swap = false) {
      // Num salto, a linha antiga sai como estava: a luz não corre por ela até o ponto novo.
      if (shown.layer && !shown.out) { shown.layer.jumped = true; leaveLine(JUMP_MS); }
      // Arrastar a posição passa por muitas linhas: as que ainda somem saem já.
      for (const old of el.stage.querySelectorAll(':scope > :not(.is-final)')) if (el.stage.children.length > 2) old.remove();
      const item = list[row];
      shown = { row, out: false, layer: null };
      straighten();
      el.lineText.textContent = item && !item.gap ? item.text : '';
      if (!item || (moving && !item.gap)) return; // quem desenha a frase é paintMoving()
      const node = document.createElement('div');
      node.className = item.gap ? 'lyrics__shown lyrics__row--gap' : 'lyrics__shown';
      el.stage.append(node);
      if (item.gap) {
        const inner = document.createElement('span');
        inner.append(...[0, 1, 2].map(() => document.createElement('i')));
        node.append(inner);
        const rings = addRings(node);
        ribbon = null;
        void node.offsetWidth;
        node.classList.add('is-on');
        shown.layer = { el: node, inner, rings, dots: Array.from(inner.children) };
        return;
      }
      const turn = deep ? host.turn() : null; // cada linha da frase se mexe do seu jeito
      node.classList.toggle('is-deep', deep);
      node.classList.toggle('is-turning', Boolean(turn));
      const timing = Model.lineTiming(list, row, host.rate(), deep);
      const [enter, stretch, arrive] = swap ? [Math.min(timing.enter, 120), Math.min(timing.stretch, 1), 0] : [timing.enter, timing.stretch, timing.arrive];
      const born = performance.now() / 1000;
      const part = () => ({ now: 0, speed: 0, left: { d: 0, v: 0 } }); // left é o que falta desfazer de uma saída interrompida
      shown.layer = { el: node, deep, size: host.size(), base: Model.lineFit(item.text), ready: born + (enter + 240 * stretch) / 1000, born, arrive, words: [], turn, seed: row, rows: [], pose: { push: part(), dim: part() } };
      layers.add(shown.layer);
      const pieces = [];
      let start = 0;
      for (const text of item.text.split('\n')) {
        const phrase = document.createElement('p');
        const { groups, tight } = Model.linePieces(text);
        phrase.classList.toggle('is-tight', tight);
        phrase.dir = RTL.test(text) ? 'rtl' : 'ltr';
        node.append(phrase);
        const took = Motion.status(phrase, text, {
          persist: true, caret: false, groups, intensity: swap ? 0 : LINE_FORCE, stretch, fit: enter, maxEnter: 0,
        });
        if (item.words) pieces.push(...glyphPieces(phrase, groups, item.words, start));
        if (deep) pieces.push(...addDepth(shown.layer, phrase, item.words ? Model.groupTimes(groups, item.words, start) : [], took));
        start += text.length + 1;
      }
      if (pieces.length) shown.layer.pieces = pieces;
      fitLine(shown.layer);
      // Na troca as palavras já nascem no lugar, e a sombra precisa aparecer com as letras.
      if (swap && !reduced()) for (const { shade } of shown.layer.words) shade.animate([{ opacity: 0, offset: 0 }], { duration: SWAP_MS, easing: 'cubic-bezier(0.45, 0.05, 0.55, 0.95)' });
      placeWords();
    }
    // Perto do fim, a linha acaba como está, e a próxima já chega do jeito novo.
    function leavingSoon(row, time) {
      if (!host.playing() || !list[row + 1]) return false;
      const rate = host.rate();
      return (Model.startOf(list, row + 1, rate) - time) / rate * 1000 - Model.lineTiming(list, row, rate).leave < 900;
    }
    function paintLine(now) {
      const cue = Model.lineCue(list, clock() + LEAD * host.rate(), host.rate());
      // Parada, a linha fica; sem movimento, ela só troca pela próxima. O som ainda
      // anda um pouco depois da pausa, com a fita desacelerando.
      const time = clock();
      if (time !== heard.time) heard = { time, at: now };
      const out = cue.out && (host.playing() || now - heard.at < 0.1) && !reduced();
      if (cue.row !== shown.row) showLine(cue.row);
      else if (shown.out && !out) keepLine();
      else if (out && !shown.out) leaveLine(Model.lineTiming(list, cue.row, host.rate(), shown.layer?.deep).exit);
      else if (stale() && !shown.out && !leavingSoon(cue.row, time)) { leaveLine(SWAP_MS, true); showLine(cue.row, true); }
      if (shown.layer?.dots && !shown.out) paintGap(shown.layer, list[shown.row], now);
      for (const layer of layers) if (layer.pieces && !layer.jumped) tell(layer, layer.pieces, now);
    }

    /* ── palavras em movimento ──
       As cenas e o desenho ficam em lyrics-mural.js. Aqui ficam o tempo, o tamanho da tela e
       a passagem suave quando a música salta. Os três pontos são os mesmos da linha única. */
    let moving = false;
    let mural = null;         // o filme desta letra, neste tamanho de tela
    let ink = false;          // a fonte já carregou
    let at = null;            // o último quadro: { time, now }
    let veil = null;          // o quadro de antes de um salto, que some por cima do novo
    const VEIL = 0.24;
    let view = Mural.sharpness(); // baixa um pouco se o computador não acompanha
    let dropTimer = 0;
    let sized = { width: 0, height: 0, since: 0 };
    const FONT = `700 100px ${getComputedStyle(document.documentElement).getPropertyValue('--font-display')}`;
    const ruler = document.createElement('canvas').getContext('2d');
    document.fonts.load(FONT).catch(() => {}).then(() => { ink = true; });
    const wantsMoving = () => el.root.dataset.mode === 'text' && synced && host.view() === 'moving' && !reduced();
    const sheet = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
    function makeMural(options) {
      ruler.font = FONT;
      return Mural.create({ measure: (text) => ruler.measureText(text), font: FONT, canvas: sheet, list, ...options });
    }
    function setMoving(value) {
      moving = value;
      el.root.toggleAttribute('data-moving', moving);
      at = veil = null;
      // A imagem some por CSS; depois disso, a memória dela é devolvida.
      clearTimeout(dropTimer);
      if (!moving) dropTimer = setTimeout(dropMural, 320);
      // Os três pontos continuam na tela; uma frase dá lugar à outra forma de ver.
      if (shown.layer?.dots && !shown.out) return;
      if (shown.layer && !shown.out) leaveLine(SWAP_MS, true);
      shown = { row: -1, out: false, layer: null };
    }
    function dropMural() {
      mural = at = veil = null;
      view = Mural.sharpness();
      finale = { age: -1, force: 0 };
      el.mural.width = el.mural.height = 1;
    }
    function keepFrame(now) {
      const last = sheet(el.mural.width, el.mural.height);
      if (at) last.getContext('2d').drawImage(el.mural, 0, 0);
      veil = { last, from: now };
    }
    /* O desfecho das outras formas de ver: a última cena acende quando a voz acaba. O tempo é
       o de quem ouve, então a luz continua passando na pausa. */
    let finale = { age: -1, force: 0 };
    function lightSpan() {
      const end = host.duration() > 0 ? host.duration() + (record?.offset || 0) : Infinity;
      return { from: mural.ending(Model.finaleAt(list, end, host.rate()), end), end };
    }
    function paintLight(dt) {
      const { from, end } = lightSpan();
      const on = clock() >= from;
      if (!on && !finale.force) return;
      const force = on ? (finale.force ? Math.min(1, finale.force + dt / (FADE_MS / 1000)) : 1) : Math.max(0, finale.force - dt / (FADE_MS / 1000));
      finale = force ? { age: Math.max(0, finale.age) + dt, force, room: finale.room ?? (end - from) / host.rate() } : { age: -1, force: 0 };
    }
    function paintMoving(now) {
      const rate = host.rate();
      let row = Model.cueRow(list, clock() + LEAD * rate, rate);
      // A primeira palavra começa a vir antes da voz: os pontos saem mais cedo.
      if (list[row]?.gap && list[row + 1] && list[row + 1].t - clock() < 0.42 * rate) row++;
      if (row !== shown.row) showLine(row);
      if (shown.layer?.dots) paintGap(shown.layer, list[shown.row], now);
      const { clientWidth: width, clientHeight: height } = el.mural;
      if (!ink || !width || !height) return;
      // Numa tela muito grande, menos pixels: as letras são grandes e a diferença não aparece.
      const k = Math.min(2, devicePixelRatio || 1, Math.sqrt(5.2e6 / (width * height))) * view.value;
      const time = voiceAt(now);
      if (at) view.see(now - at.now);
      if (sized.width !== width || sized.height !== height) sized = { width, height, since: now };
      const size = Math.min(1, host.size());
      const fresh = !mural || mural.list !== list;
      // Enquanto a janela muda de tamanho, o desenho só encolhe ou cresce junto.
      const changed = !fresh && (mural.size !== size || !mural.fits(rate)
        || ((mural.width !== width || mural.height !== height) && now - sized.since > 0.15));
      const jumped = !at || Math.abs(time - at.time) > 0.1 + 3 * rate * Math.min(0.1, now - at.now);
      // Arrastando a barra, os saltos vêm um atrás do outro: a passagem que já começou vai até o fim.
      // Voltar a música no desfecho troca de cena de uma vez, sob a passagem: há palavras que ainda nem foram cantadas.
      const leaving = jumped && !fresh && finale.force > 0 && clock() < lightSpan().from;
      if ((changed || jumped) && (!veil || leaving)) keepFrame(now);
      if (leaving) finale = { age: -1, force: 0 };
      if (fresh || changed) mural = makeMural({ width, height, rate, size });
      mural.tune(rate);
      paintLight(at ? Math.min(0.1, now - at.now) : 0);
      const [w, h] = [Math.round(width * k), Math.round(height * k)];
      if (el.mural.width !== w || el.mural.height !== h) { el.mural.width = w; el.mural.height = h; }
      const c = el.mural.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, w, h);
      const fit = Math.min(width / mural.width, height / mural.height);
      mural.draw(c, { time, sway: now, k: k * fit, x: (width / fit - mural.width) / 2, y: (height / fit - mural.height) / 2, finale });
      at = { time, now };
      const p = veil ? (now - veil.from) / VEIL : 1;
      if (p >= 1) { veil = null; mural.warm(time, k, 3, () => performance.now()); return; }
      const shift = p * p * (3 - 2 * p);
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = `rgb(0 0 0 / ${shift})`;
      c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = 1 - shift;
      c.drawImage(veil.last, 0, 0, w, h);
      c.restore();
    }

    /* ── profundidade ──
       A câmera flutua na frente da letra. Cada palavra é uma camada com a sombra dela
       atrás, e aqui só mudam transform e a opacidade da sombra: o navegador não
       redesenha as letras. As contas ficam em Model. */
    const { DEPTH } = Model;
    const layers = new Set(); // as linhas na tela, contando as que ainda saem
    let space = { unit: 0, view: 0 };
    let tilted = false;
    let presence = 0;         // a câmera começa e para aos poucos quando a exibição muda
    let swing = 0;            // presence sem arranque nem freada
    let lean = { yaw: 0, pitch: 0 };
    const STRAIGHT = 0.002;
    function leaning(now, dt) {
      const goal = deep && !reduced() ? 1 : 0;
      presence = reduced() ? 0 : presence + (goal - presence) * (1 - Math.exp(-dt * 2.5));
      const { yaw, pitch } = Model.camera(now, host.turn() ? 1 : 0);
      // Parte e chega parada: sem isso, a virada das linhas começaria de repente.
      swing = presence * presence * (3 - 2 * presence);
      lean = { yaw: yaw * swing, pitch: pitch * swing };
      return lean;
    }
    // Cria a sombra de cada palavra e devolve as que vêm para a frente com a voz.
    function addDepth(layer, phrase, times, took) {
      const letters = phrase.querySelectorAll('.eph').length;
      let from = 0;
      return Array.from(phrase.querySelectorAll('.eph-word')).flatMap((node, i) => {
        const shade = document.createElement('span');
        shade.className = 'lyrics__shade';
        shade.dataset.text = node.textContent.trim();
        node.prepend(shade);
        const word = { el: node, shade, up: 0, timed: Boolean(times[i]), delay: took * from / letters };
        from += node.querySelectorAll('.eph').length;
        layer.words.push(word);
        if (!times[i]) return [];
        const voiced = [{ ...times[i], at: Model.lift, put: (up) => { word.up = up; } }];
        if (layer.turn?.words) { word.loud = 0; voiced.push({ ...times[i], at: Model.voicing, put: (loud) => { word.loud = loud; } }); }
        return voiced;
      });
    }
    function placeWords() {
      const unit = parseFloat(getComputedStyle(el.stage).fontSize) || 16;
      space = { unit, view: unit * DEPTH.view };
      const middle = [el.stage.offsetWidth / 2, el.stage.offsetHeight / 2];
      for (const layer of layers) for (const word of layer.words) {
        let x = word.el.offsetWidth / 2 - middle[0], y = word.el.offsetHeight / 2 - middle[1];
        for (let node = word.el; node && node !== el.stage; node = node.offsetParent) { x += node.offsetLeft; y += node.offsetTop; }
        const size = parseFloat(getComputedStyle(word.el).fontSize) || unit;
        const width = word.el.offsetWidth;
        Object.assign(word, { x, y, size, width, front: Model.reach(size, width, unit) });
      }
      for (const layer of layers) if (layer.turn) layer.rows = Model.splitRows(layer.words, layer.seed, unit, middle[0], layer.turn.own, layer.turn.force);
    }
    function paintDepth(now, dt) {
      for (const layer of layers) if (!layer.el.isConnected) layers.delete(layer);
      if (reduced()) {
        if (tilted) for (const node of [el.stage, ...el.stage.querySelectorAll('.eph-word, .lyrics__shade')]) { node.style.transform = ''; node.style.opacity = ''; }
        tilted = false;
        return;
      }
      tilted = true;
      const { unit, view } = space;
      if (deep || presence >= STRAIGHT) el.stage.style.transform = `perspective(${view || 1}px) rotateX(${lean.pitch.toFixed(4)}deg) rotateY(${lean.yaw.toFixed(4)}deg)`;
      for (const layer of layers) {
        const { gone, born, arrive, words, pose } = layer;
        // Num salto a saída é curta, e a linha anda menos para não passar correndo.
        const out = gone ? Model.leaving((now - gone.at) * 1000, gone.ms) : { push: 0, dim: 0 };
        for (const key of ['push', 'dim']) {
          const { left, now: before } = pose[key];
          pose[key].left = Model.springStep(left.d, left.v, dt);
          pose[key].now = out[key] + pose[key].left.d;
          if (dt) pose[key].speed = (pose[key].now - before) / dt;
        }
        for (const row of layer.rows) row.turn = Model.rowTurn(row, now, Math.min(layer.turn.force, row.limit) * swing, layer.turn.own);
        for (const word of words) {
          const row = word.row?.turn;
          const turn = row && layer.turn.words ? Model.wordTurn(word, row, now, layer.turn.force * swing, word.loud) : row;
          const come = Model.entering((now - born) * 1000, word.delay, arrive);
          const { x, y, z, shade } = Model.place(word, { up: word.up, ...come, push: pose.push.now, dim: pose.dim.now }, unit, lean, row);
          word.el.style.transform = `translate3d(${x.toFixed(2)}px, ${(y + (turn?.bob || 0)).toFixed(2)}px, ${z.toFixed(2)}px)${turn ? ` rotateX(${turn.pitch.toFixed(3)}deg) rotateY(${turn.yaw.toFixed(3)}deg) rotateZ(${turn.roll.toFixed(3)}deg)` : ''}`;
          word.shade.style.transform = `translate3d(0, ${shade.y.toFixed(4)}em, ${shade.z.toFixed(2)}px)`;
          word.shade.style.opacity = shade.alpha.toFixed(3);
        }
      }
    }
    // Escondido, o palco mede zero: ficam as medidas boas. Desenhar já evita um quadro fora do lugar.
    new ResizeObserver(() => {
      if (!el.stage.offsetWidth) return;
      for (const layer of layers) fitLine(layer);
      placeWords();
      if (lineView()) paintDepth(performance.now() / 1000, 0);
    }).observe(el.stage);
    function layout() {
      const form = el.root.dataset.mode === 'form';
      const clip = el.root.dataset.mode === 'clip';
      const line = !form && !clip && synced && host.view() !== 'column';
      deep = line && host.view() === 'depth';
      if (moving !== wantsMoving()) setMoving(!moving);
      const lost = line && el.text.contains(document.activeElement);
      el.root.dataset.view = line ? 'line' : 'column';
      el.text.hidden = form || clip || line;
      el.line.hidden = !line;
      el.view.hidden = form || clip || !synced;
      el.makeVideo.hidden = form || clip || !synced;
      el.view.classList.toggle('is-on', line);
      el.view.title = `${viewName()} (V muda a exibição)`;
      el.view.setAttribute('aria-label', `Exibição da letra: ${viewName()}`);
      if (lost) playButton().focus({ preventScroll: true, focusVisible: false });
    }
    /* Na coluna, o texto some por um instante, muda de tamanho e volta. Na linha única, quem
       troca é paintLine(). */
    let column = 0;
    let resizing = false;
    function sizeColumn() {
      const apply = () => {
        resizing = false;
        column = host.size();
        el.text.style.setProperty('--lyrics-size', column);
        if (el.text.hidden || !synced || !nodes.length) return;
        nodes.forEach(settle);
        measure();
        if (following) el.text.scrollTop = target();
      };
      if (column === host.size() || resizing) return;
      if (!isOpen || el.text.hidden || reduced()) { apply(); return; }
      resizing = true;
      const ease = { duration: 150, easing: 'ease-in-out', fill: 'forwards' };
      const away = el.text.animate([{ opacity: 0 }], ease);
      away.onfinish = () => {
        apply();
        el.text.animate([{ opacity: 0 }, { opacity: 1 }], { ...ease, duration: 260, fill: 'none' });
        away.cancel();
      };
    }
    function resize(step) {
      if (el.root.dataset.mode !== 'text') return;
      const size = Math.max(0.7, Math.min(1.5, host.size() + step * 0.05));
      host.setSize(size);
      notice(`Tamanho ${Math.round(size * 100)}%${moving && size > 1 ? '. Nesta forma, a letra já ocupa a tela' : ''}`);
    }
    /* Entre a coluna e a linha única, o que está na tela some antes, e a coluna volta
       aos poucos. Trocando de novo no meio, vale a última escolha. */
    let switching = null;
    function viewChanged() {
      if (switching) return;
      const before = el.root.dataset.view;
      const next = synced && host.view() !== 'column' ? 'line' : 'column';
      if (!isOpen || el.root.dataset.mode !== 'text' || next === before || reduced()) { swapView(before); return; }
      const away = switching = (before === 'line' ? el.line : el.text).animate([{ opacity: 0 }], { duration: 150, easing: 'ease-in-out', fill: 'forwards' });
      away.onfinish = () => {
        switching = null;
        swapView(before);
        if (el.root.dataset.view !== before && !el.text.hidden) el.text.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-in-out' });
        away.cancel();
      };
    }
    function swapView(before) {
      layout();
      sizeColumn();
      // Se só a animação da linha mudou, quem troca é paintLine().
      if (!isOpen || el.root.dataset.view === before) return;
      unlight();
      clearLine();
      nodes.forEach(settle);
      following = true;
      clearTimeout(freeTimer);
      delete el.root.dataset.free;
      enter();
      wake();
    }
    const viewName = () => host.views.find(([id]) => id === host.view())?.[1] || '';
    function toggleView(step = 1) {
      if (el.root.dataset.mode !== 'text' || !synced) return;
      const at = host.views.findIndex(([id]) => id === host.view());
      host.setView(host.views[(at + step + host.views.length) % host.views.length][0]);
      notice(viewName());
    }
    // Um aviso curto no canto.
    function notice(text) {
      el.saidText.textContent = text;
      el.root.dataset.said = '1';
      Motion.status(el.said, text, { caret: false, onDone: () => { delete el.root.dataset.said; } });
    }
    el.view.addEventListener('click', (e) => {
      toggleView();
      // Depois do mouse, Espaço continua pausando a música.
      if (e.detail) playButton().focus({ preventScroll: true, focusVisible: false });
    });

    /* ── rolar com a mão ── */
    function release() {
      if (!synced) return;
      following = false;
      el.root.dataset.free = '1';
      clearTimeout(freeTimer);
      freeTimer = setTimeout(follow, FREE_MS);
    }
    function follow() {
      clearTimeout(freeTimer);
      if (following) return;
      // Pausada, ou com o teclado escolhendo uma linha, a letra espera.
      if (isOpen && (!host.playing() || el.text.querySelector(':focus-visible'))) { freeTimer = setTimeout(follow, FREE_MS); return; }
      resume(false);
    }
    function resume(cascade) {
      clearTimeout(freeTimer);
      following = true;
      delete el.root.dataset.free;
      if (nodes.length && synced && !lineView()) moveTo(active, { cascade });
    }
    el.text.addEventListener('wheel', (e) => { if (!e.ctrlKey) release(); }, { passive: true });
    el.text.addEventListener('touchmove', release, { passive: true });
    // O embalo do toque continua depois que o dedo sai.
    el.text.addEventListener('scroll', () => { if (!following) release(); }, { passive: true });

    function choose(i) {
      const row = list[i];
      if (!synced || !row || row.gap) return;
      following = true;
      delete el.root.dataset.free;
      clearTimeout(freeTimer);
      host.seek(Math.max(0, row.t - (record?.offset || 0)));
      if (i === active) moveTo(i, { cascade: false });
    }
    el.text.addEventListener('click', (e) => {
      const row = e.target.closest('[data-row]');
      if (row) choose(+row.dataset.row);
    });
    el.text.addEventListener('keydown', (e) => {
      const from = nodes.findIndex((n) => n.el === document.activeElement);
      if (from < 0 || !/^(ArrowUp|ArrowDown|Home|End)$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      const sung = nodes.map((n, i) => (n.dots ? -1 : i)).filter((i) => i >= 0);
      const at = sung.indexOf(from);
      const to = { ArrowUp: sung[at - 1], ArrowDown: sung[at + 1], Home: sung[0], End: sung[sung.length - 1] }[e.key];
      if (to == null) return;
      release();
      roving(to);
      nodes[to].el.focus({ preventScroll: true });
      measure();
      el.text.scrollTo({ top: Math.max(0, nodes[to].top - anchor()), behavior: reduced() ? 'auto' : 'smooth' });
    });

    /* ── ajuste do tempo ── */
    function paintOffset() {
      const value = record?.offset || 0;
      el.offset.textContent = Model.offsetText(value);
      el.later.disabled = value <= -OFFSET_MAX;
      el.earlier.disabled = value >= OFFSET_MAX;
    }
    function nudge(by) {
      if (!record) return;
      record.offset = Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, Math.round((record.offset + by) * 100) / 100));
      paintOffset();
      video.shifted();
      store.put(record).catch(() => {});
    }
    // Segurar repete: uma introdução longa pede vários segundos de ajuste.
    function holdable(button, act) {
      let timer = 0;
      let held = false;
      const stop = () => { clearTimeout(timer); timer = 0; };
      const again = () => { held = true; act(); timer = setTimeout(again, 70); };
      button.addEventListener('pointerdown', (e) => { if (e.button === 0) { held = false; stop(); timer = setTimeout(again, 420); } });
      ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((type) => button.addEventListener(type, stop));
      // No teclado (detail 0) não há como segurar.
      button.addEventListener('click', (e) => { if (!held || !e.detail) act(); held = false; });
    }
    holdable(el.later, () => nudge(-OFFSET_STEP));
    holdable(el.earlier, () => nudge(OFFSET_STEP));

    /* ── letra e formulário ── */
    const say = (text = '') => { el.message.textContent = text; el.message.hidden = !text; };
    function setMode(mode) {
      if (mode !== 'clip') video.close();
      el.root.dataset.mode = mode;
      const form = mode === 'form';
      el.form.hidden = !form;
      el.change.hidden = form || mode === 'clip';
      el.back.hidden = !record;
      el.remove.hidden = !record;
      el.formTitle.textContent = record ? 'Trocar letra' : 'Buscar letra';
      layout();
      wake();
    }
    function show() {
      build();
      markUse();
      paintOffset();
      setMode(record ? 'text' : 'form');
      if (record && isOpen) enter();
    }
    // Primeira vez na tela: as linhas sobem em cascata até o lugar.
    function enter() {
      if (!synced) return;
      if (lineView()) { clearLine(); return; } // a linha entra no próximo quadro
      active = Model.cueRow(list, clock() + LEAD * host.rate(), host.rate());
      mark();
      measure();
      el.text.scrollTop = target();
      if (reduced()) return;
      const now = performance.now() / 1000;
      nodes.forEach((n, i) => {
        const y = n.top - el.text.scrollTop;
        if (y < -200 || y > el.text.clientHeight) return;
        n.d = n.goal = 56;
        n.v = 0;
        n.release = now + Model.rowDelay(i, active);
        place(n);
      });
    }

    /* ── vídeo de um trecho ── */
    const video = window.LyricsVideo.create({
      ...host,
      createArt,
      createMural: makeMural,
      holdable,
      list: () => list,
      offset: () => record?.offset || 0,
      track: () => listen(),
      heading: () => ({ title: el.title.textContent, artist: el.artist.textContent }),
      onBack: () => leaveVideo(),
    });
    function openVideo() {
      if (el.root.dataset.mode !== 'text' || !synced) return;
      unlight();
      clearLine();
      setMode('clip');
      video.open();
    }
    function leaveVideo() {
      setMode('text');
      following = true;
      enter();
      el.makeVideo.focus({ preventScroll: true, focusVisible: false });
    }
    el.makeVideo.addEventListener('click', openVideo);

    async function use(text, source, id) {
      const parsed = Model.parse(text);
      if (!parsed.lines.length) return false;
      cancelSearch();
      record = { key: song.key, text, source, id, savedAt: Date.now(), ...naming,
        offset: record?.text === text ? record.offset : 0 }; // voltar à mesma letra não perde o ajuste
      if (naming) head(naming);
      say();
      show();
      // A letra some junto com o formulário que tinha o foco.
      if (isOpen) playButton().focus({ preventScroll: true, focusVisible: false });
      try { await store.put(record); } catch (_) { say('A letra vale só até fechar o app: o navegador não deixou guardar.'); }
      return true;
    }

    function cancelSearch() {
      searching?.abort();
      searching = null;
      dots.set(null);
      el.busy.hidden = true;
      el.search.disabled = false;
      el.search.removeAttribute('aria-busy');
    }
    const KIND = { words: 'Palavra por palavra', lines: 'Linha por linha', text: 'Só o texto' };
    let naming = null;        // os nomes na ordem certa, quando o título do vídeo veio trocado
    let offered = [];         // { button, label, text, kind, id } de cada letra na lista
    function markUse() {
      const same = offered.filter(({ text }) => record?.text === text);
      const current = same.find(({ id }) => id === record.id) || same[0];
      for (const item of offered) {
        const { button, label, kind } = item;
        const inUse = item === current;
        if (inUse) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
        label.textContent = inUse ? `Em uso, ${KIND[kind].toLowerCase()}` : KIND[kind];
      }
    }
    function paintResults(found) {
      el.results.textContent = '';
      el.results.hidden = !found.length;
      offered = [];
      for (const { result, title, album, kind, off, first } of found) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'lyrics__result';
        const part = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
        const text = result.synced || result.plain;
        const label = part(`lyrics__result-kind${kind === 'words' ? ' is-best' : ''}`, '');
        button.append(
          part('lyrics__result-title', title || 'Sem título'),
          label,
          part('lyrics__result-artist', [result.artist, album].filter(Boolean).join(', ')),
          part('lyrics__result-time', Model.offText(off)),
          part('lyrics__result-first', first),
        );
        button.addEventListener('click', () => { use(text, 'lrclib', result.id); });
        item.append(button);
        el.results.append(item);
        offered.push({ button, label, text, kind, id: result.id });
      }
      markUse();
    }
    /* Primeiro as que têm a duração da música; o resto espera um clique. */
    function offer({ best, others }) {
      const length = song.duration > 0 ? Model.lengthText(song.duration) : '';
      const total = best.length + others.length;
      paintResults(best.length ? best : others);
      if (!best.length) {
        const one = total === 1;
        const apart = others.every(({ off }) => off !== null && Math.abs(off) > Model.FIT);
        const why = others.every(({ kind }) => kind === 'text') ? ', só com o texto'
          : apart ? `${one ? ', com duração diferente da' : ', nenhuma com a duração da'} sua música, que é de ${length}` : '';
        say(`${one ? 'Uma letra encontrada' : `${total} letras encontradas`}${why}.`);
      }
      else say(`${best.length === 1 ? 'Uma letra combina' : `${best.length} letras combinam`} com a duração desta música (${length}).`);
      if (!best.length || !others.length) return;
      const item = document.createElement('li');
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn btn--ghost lyrics__more';
      more.textContent = others.length === 1 ? 'Ver outra versão' : `Ver outras ${others.length} versões`;
      more.addEventListener('click', (e) => {
        paintResults([...best, ...others]);
        el.results.children[best.length].firstElementChild.focus({ focusVisible: e.detail === 0 });
      });
      item.append(more);
      el.results.append(item);
    }
    el.form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (searching || !song) return;
      const query = { title: el.askTitle.value.trim(), artist: el.askArtist.value.trim() };
      el.askTitle.setAttribute('aria-invalid', String(!query.title));
      if (!query.title) { say('Escreva o título da música.'); el.askTitle.focus(); return; }
      const asked = song;
      const control = new AbortController();
      searching = control;
      say();
      paintResults([]);
      el.busy.hidden = false;
      dots.set('double');
      el.search.disabled = true;
      el.search.setAttribute('aria-busy', 'true');
      try {
        const results = await searchOnline(query, control.signal);
        if (searching !== control) return;
        cancelSearch();
        const wanted = Model.orient(results, { ...query, duration: asked.duration });
        if (wanted.title !== query.title) {
          naming = { title: wanted.title, artist: wanted.artist };
          el.askTitle.value = naming.title;
          el.askArtist.value = naming.artist;
        }
        const found = Model.arrange(results, wanted);
        const first = (found.best[0] || found.others[0])?.result;
        if (!first) { say('Nenhuma letra com esse título e artista. Confira a escrita ou abra um arquivo .lrc.'); return; }
        const sure = !record && Model.sureMatch(first, wanted);
        offer(found);
        if (sure) await use(first.synced, 'lrclib', first.id);
      } catch (err) {
        if (searching !== control) return;
        cancelSearch();
        say(err.message);
      }
    });
    el.askTitle.addEventListener('input', () => { el.askTitle.removeAttribute('aria-invalid'); });
    el.change.addEventListener('click', () => { setMode('form'); el.askTitle.focus(); });
    el.back.addEventListener('click', () => { cancelSearch(); say(); setMode('text'); resume(false); el.change.focus(); });
    el.remove.addEventListener('click', () => {
      const { key } = song;
      record = null;
      cancelSearch();
      show();
      say('Letra removida desta música.');
      el.askTitle.focus();
      store.remove(key).catch(() => {});
    });
    el.open.addEventListener('click', () => { el.file.value = ''; el.file.click(); });
    el.file.addEventListener('change', () => { if (el.file.files[0]) openFile(el.file.files[0]); });

    async function openFile(file) {
      if (!song || video.refuse()) return false;
      const asked = song;
      let text = '';
      if (file.size <= 1024 * 1024) { try { text = await readText(file); } catch (_) { /* ilegível */ } }
      if (song !== asked) return false;
      if (text && !text.includes('\u0000') && await use(text, 'file')) return true;
      setMode('form');
      say(`${file.name} não tem uma letra que dê para ler. Use um arquivo .lrc ou .txt.`);
      return false;
    }

    /* ── música ── */
    function setCover(src) {
      const wanted = src || '';
      if (el.coverImage.dataset.src === wanted) return;
      el.coverImage.dataset.src = wanted;
      el.cover.hidden = true;
      if (!wanted) { art.set(null); return; }
      const image = new Image();
      image.referrerPolicy = 'no-referrer';
      image.onload = () => {
        if (el.coverImage.dataset.src !== wanted) return;
        el.coverImage.src = wanted;
        el.cover.hidden = false;
        art.set(image);
      };
      image.onerror = () => { if (el.coverImage.dataset.src === wanted) art.set(null); };
      image.src = wanted;
    }
    function head({ title, artist }) {
      el.title.textContent = title;
      el.artist.textContent = artist;
      el.artist.hidden = !artist;
      el.askTitle.value = title;
      el.askArtist.value = artist;
    }
    async function songChanged() {
      const info = host.song();
      const token = ++loadToken;
      video.close(); // já, antes que um quadro aplique o corte na música nova
      cancelSearch();
      say();
      paintResults([]);
      record = null;
      rhythm = null;
      build(); // a letra anterior sai já, sem esperar o banco responder
      if (!info) { song = null; close(); return; }
      const guess = Model.guessSong(info);
      song = { key: Model.songKey(info), duration: info.duration };
      naming = null;
      head(guess);
      el.askTitle.removeAttribute('aria-invalid');
      if (isOpen) setCover(info.thumbnail);
      const asked = song;
      const saved = await store.get(song.key).catch(() => null);
      if (token !== loadToken || song !== asked || record) return;
      if (saved && typeof saved.text === 'string') record = { ...saved, offset: Number(saved.offset) || 0 };
      if (record && typeof record.title === 'string') {
        naming = { title: record.title, artist: String(record.artist || '') };
        head(naming);
      }
      show();
    }

    /* ── abrir e fechar ── */
    function wake() {
      clearTimeout(idleTimer);
      delete el.root.dataset.idle;
      if (!isOpen) return;
      el.root.classList.toggle('is-paused', !host.playing());
      if (!host.playing() || el.root.dataset.mode !== 'text') return;
      idleTimer = setTimeout(() => {
        const typing = el.root.querySelector(':focus-visible');
        if (isOpen && host.playing() && el.root.dataset.mode === 'text' && (!typing || el.text.contains(typing))) el.root.dataset.idle = '1';
      }, IDLE_MS);
    }
    ['pointermove', 'pointerdown', 'keydown'].forEach((type) => el.root.addEventListener(type, wake, { passive: true }));

    // Com os controles escondidos, o primeiro toque só os traz de volta.
    let woke = false;
    el.root.addEventListener('pointerdown', (e) => {
      const hit = (box) => { const r = box.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
      woke = Boolean(el.root.dataset.idle) && (hit(el.tools) || hit(el.controls));
    }, true);
    el.root.addEventListener('click', (e) => {
      if (woke && e.detail) { e.preventDefault(); e.stopPropagation(); }
      woke = false;
    }, true);

    let closeTimer = 0;
    /* Enquanto a tela some, o que se mexia continua: parar tudo no primeiro quadro
       fazia as linhas saltarem para o lugar à vista. */
    let settleClosed = null;
    function finishClose() {
      clearTimeout(closeTimer);
      settleClosed?.();
      settleClosed = null;
    }
    function open() {
      if (isOpen || !song) return;
      finishClose();
      sizeColumn();
      isOpen = true;
      focusBack = document.activeElement;
      host.onOpen?.();
      el.root.hidden = false;
      el.root.inert = false;
      for (const sibling of el.root.parentElement.children) {
        if (sibling === el.root) continue;
        background.set(sibling, sibling.inert);
        sibling.inert = true;
      }
      setCover(host.song()?.thumbnail);
      void el.root.offsetWidth;
      el.root.classList.add('is-on');
      following = true;
      delete el.root.dataset.free;
      if (record) { setMode('text'); enter(); } else setMode('form');
      if (!deep) { presence = 0; el.stage.style.transform = ''; }
      const first = record ? playButton() : el.search;
      first.focus({ preventScroll: true, focusVisible: false });
      lastFrame = performance.now() / 1000;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
      wake();
    }
    function close({ restoreFocus = true } = {}) {
      if (!isOpen) return;
      isOpen = false;
      const hideVideo = video.close({ keep: true });
      clearTimeout(idleTimer);
      clearTimeout(freeTimer);
      cancelSearch();
      settleClosed = () => {
        cancelAnimationFrame(raf);
        nodes.forEach(settle);
        dropMural();
        hideVideo?.();
      };
      delete el.root.dataset.idle;
      el.root.inert = true;
      el.root.classList.remove('is-on');
      for (const [sibling, inert] of background) sibling.inert = inert;
      background.clear();
      host.onClose?.();
      if (restoreFocus) {
        focusBack?.focus({ preventScroll: true, focusVisible: false });
        // Quem veio do modo foco não encontra mais o botão de lá.
        if (document.activeElement !== focusBack) $('btnLyrics').focus({ preventScroll: true, focusVisible: false });
      }
      // Sem música não há o que continuar desenhando.
      if (!song) finishClose();
      closeTimer = setTimeout(() => { finishClose(); el.root.hidden = true; }, reduced() ? 0 : 280);
    }
    el.exit.addEventListener('click', () => close());
    el.root.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const stops = Array.from(el.root.querySelectorAll('button:not(:disabled), input:not(:disabled), [role="slider"]'))
        .filter((node) => node.tabIndex >= 0 && node.getClientRects().length);
      const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
      if (stops.includes(document.activeElement) && document.activeElement !== edge) return;
      e.preventDefault();
      (e.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
    });
    let size = '';
    new ResizeObserver(([{ contentRect: { width, height } }]) => {
      const before = size;
      size = width && height ? `${width} ${height}` : '';
      // Aparecer na tela não é mudar de tamanho: a entrada em cascata segue.
      if (!before || before === size) return;
      if (!isOpen || !synced || !nodes.length || !following) return;
      nodes.forEach(settle);
      measure();
      el.text.scrollTop = target();
    }).observe(el.text);

    // Esc sai do vídeo antes de fechar a letra.
    function back() {
      if (isOpen && el.root.dataset.mode === 'clip') video.back(); else close();
    }
    return { open, close, back, viewChanged, toggleView, resize, songChanged, openFile, playbackChanged: wake, get isOpen() { return isOpen; }, refuse: video.refuse, get busy() { return video.busy; }, get hasSong() { return Boolean(song); } };
  }

  return { create };
})();
