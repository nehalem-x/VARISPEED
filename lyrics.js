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
  const $ = (id) => document.getElementById(id);
  const LEAD = 0.12;            // a cor começa a mudar um pouco antes da voz
  const FREE_MS = 4000;         // quem rolou a letra tem este tempo para ler
  const IDLE_MS = 3000;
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
     A capa vira uma mancha de cor borrada uma vez só. Três cópias dela giram
     devagar numa tela pequena, que o CSS amplia: o desenho custa quase nada e o
     navegador move uma camada em vez de várias. */
  const BLOB = 160;
  const ART_MS = 40;
  function paintBlob(image) {
    const flat = document.createElement('canvas');
    flat.width = flat.height = BLOB;
    const c = flat.getContext('2d');
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const crop = [(image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side];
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
    return { flat, round, alpha: 0 };
  }

  function createArt(canvas) {
    const c = canvas.getContext('2d');
    let blobs = [];       // a capa atual por último; as antigas somem embaixo dela
    let drawn = 0;
    let turn = 40;        // segundos de giro, para começar com as cores já espalhadas
    const spin = (image, x, y, size, angle) => {
      c.setTransform(1, 0, 0, 1, x, y);
      c.rotate(angle);
      c.drawImage(image, -size / 2, -size / 2, size, size);
    };
    function draw(ts, still) {
      const dt = drawn ? Math.min(0.25, (ts - drawn) / 1000) : 0;
      if (drawn && ts - drawn < ART_MS) return;
      drawn = ts;
      if (!still) turn += dt;
      const w = canvas.width, h = canvas.height;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.fillStyle = '#000';
      c.fillRect(0, 0, w, h);
      for (const blob of blobs) {
        blob.alpha = still ? (blob.leaving ? 0 : 1) : Math.max(0, Math.min(1, blob.alpha + (blob.leaving ? -dt : dt) / 1.2));
        c.globalAlpha = blob.alpha;
        const a = turn * Math.PI * 2;
        spin(blob.flat, w / 2, h / 2, w * 1.5, a / 110);
        spin(blob.round, w * (0.78 + 0.1 * Math.sin(a / 90)), h * (0.3 + 0.2 * Math.cos(a / 70)), w * 0.95, -a / 76);
        spin(blob.round, w * (0.2 + 0.12 * Math.cos(a / 80)), h * (0.75 + 0.2 * Math.sin(a / 100)), w * 0.95, a / 92);
      }
      blobs = blobs.filter((blob) => !blob.leaving || blob.alpha > 0);
      // Branco sobre a capa mais clara ainda precisa de contraste.
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.fillStyle = 'rgb(0 0 0 / 0.58)';
      c.fillRect(0, 0, w, h);
    }
    return {
      draw,
      set(image) {
        blobs.forEach((blob) => { blob.leaving = true; });
        if (image) blobs.push(paintBlob(image));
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
           time(), rate(), playing(), seek(t), onOpen(), onClose() */
  function create(host) {
    const el = {
      root: $('lyrics'), art: $('lyricsArt'), cover: $('lyricsCover'), coverImage: $('lyricsCoverImage'),
      title: $('lyricsTitle'), artist: $('lyricsArtist'), text: $('lyricsText'), tools: $('lyricsTools'), controls: $('lyrics').querySelector('.lyrics__controls'),
      earlier: $('lyricsEarlier'), later: $('lyricsLater'), offset: $('lyricsOffset'), change: $('lyricsChange'),
      exit: $('lyricsExit'), form: $('lyricsForm'), formTitle: $('lyricsFormTitle'),
      askTitle: $('lyricsAskTitle'), askArtist: $('lyricsAskArtist'), search: $('lyricsSearch'), open: $('lyricsOpenFile'),
      back: $('lyricsBack'), remove: $('lyricsRemove'), file: $('lyricsFile'), message: $('lyricsMessage'),
      busy: $('lyricsBusy'), results: $('lyricsResults'),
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
      active = -1;
      following = true;
      clearTimeout(freeTimer);
      delete el.root.dataset.free;
      const parsed = record ? Model.parse(record.text) : { synced: false, lines: [] };
      synced = parsed.synced;
      list = synced ? Model.rows(parsed.lines) : parsed.lines;
      nodes = list.map((row, i) => {
        const node = document.createElement(row.gap ? 'div' : synced ? 'button' : 'p');
        node.className = row.gap ? 'lyrics__row lyrics__row--gap' : 'lyrics__row';
        const inner = document.createElement('span');
        if (row.gap) {
          node.setAttribute('aria-hidden', 'true');
          inner.append(...[0, 1, 2].map(() => document.createElement('i')));
        } else {
          inner.textContent = row.text;
          if (synced) { node.type = 'button'; node.tabIndex = -1; node.dataset.row = String(i); }
        }
        node.append(inner);
        el.text.append(node);
        return { el: node, inner, dots: row.gap ? Array.from(inner.children) : null, top: 0, d: 0, v: 0, goal: 0, release: 0 };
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
    function paintGap(now) {
      const n = nodes[active];
      if (!n?.dots) return;
      const fill = Model.gapFill(list[active], clock());
      n.dots.forEach((dot, i) => { dot.style.opacity = (0.25 + 0.75 * fill[i]).toFixed(3); });
      const breath = reduced() ? 1 : 1 + 0.07 * Math.sin(now * 1.6);
      n.inner.style.scale = breath.toFixed(4);
    }

    function frame(ts) {
      raf = requestAnimationFrame(frame);
      const now = ts / 1000;
      const dt = Math.min(0.05, Math.max(0, now - lastFrame));
      lastFrame = now;
      art.draw(ts, reduced());
      if (!synced || !nodes.length || el.root.dataset.mode !== 'text') return;
      const next = Model.activeRow(list, clock() + LEAD * host.rate());
      if (next !== active) {
        const left = nodes[active];
        // Sai do respiro pelo CSS: os pontos encolhem e somem.
        if (left?.dots) left.inner.style.scale = '';
        moveTo(next, { cascade: next === active + 1 });
      }
      step(performance.now() / 1000, dt);
      paintGap(now);
    }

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
      if (nodes.length && synced) moveTo(active, { cascade });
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
      store.put(record).catch(() => {});
    }
    // Segurar repete: uma introdução longa pede vários segundos de ajuste.
    function holdable(button, by) {
      let timer = 0;
      let held = false;
      const stop = () => { clearTimeout(timer); timer = 0; };
      const again = () => { held = true; nudge(by); timer = setTimeout(again, 70); };
      button.addEventListener('pointerdown', (e) => { if (e.button === 0) { held = false; stop(); timer = setTimeout(again, 420); } });
      ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((type) => button.addEventListener(type, stop));
      // No teclado (detail 0) não há como segurar.
      button.addEventListener('click', (e) => { if (!held || !e.detail) nudge(by); held = false; });
    }
    holdable(el.later, -OFFSET_STEP);
    holdable(el.earlier, OFFSET_STEP);

    /* ── letra e formulário ── */
    const say = (text = '') => { el.message.textContent = text; el.message.hidden = !text; };
    function setMode(mode) {
      el.root.dataset.mode = mode;
      const form = mode === 'form';
      el.form.hidden = !form;
      el.text.hidden = form;
      el.change.hidden = form;
      el.back.hidden = !record;
      el.remove.hidden = !record;
      el.formTitle.textContent = record ? 'Trocar letra' : 'Buscar letra';
      wake();
    }
    function show() {
      build();
      paintOffset();
      setMode(record ? 'text' : 'form');
      if (record && isOpen) enter();
    }
    // Primeira vez na tela: as linhas sobem em cascata até o lugar.
    function enter() {
      if (!synced) return;
      active = Model.activeRow(list, clock() + LEAD * host.rate());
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

    async function use(text, source) {
      const parsed = Model.parse(text);
      if (!parsed.lines.length) return false;
      cancelSearch();
      record = { key: song.key, text, offset: 0, source, savedAt: Date.now() };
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
    function paintResults(results) {
      el.results.textContent = '';
      el.results.hidden = !results.length;
      for (const result of results) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'lyrics__result';
        const part = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
        button.append(
          part('lyrics__result-title', result.title || 'Sem título'),
          part('lyrics__result-time mono', result.duration ? Model.lengthText(result.duration) : ''),
          part('lyrics__result-artist', [result.artist, result.album].filter(Boolean).join(', ')),
          part('lyrics__result-kind', result.synced ? 'Acompanha a música' : 'Só o texto'),
        );
        button.addEventListener('click', () => { use(result.synced || result.plain, 'lrclib'); });
        item.append(button);
        el.results.append(item);
      }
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
        const wanted = { ...query, duration: asked.duration };
        const found = Model.rank(await searchOnline(query, control.signal), wanted);
        if (searching !== control) return;
        cancelSearch();
        if (!found.length) { say('Nenhuma letra com esse título e artista. Confira a escrita ou abra um arquivo .lrc.'); return; }
        paintResults(found);
        if (!record && Model.sureMatch(found[0], wanted) && await use(found[0].synced, 'lrclib')) return;
        say(found.length === 1 ? 'Uma letra encontrada.' : `${found.length} letras encontradas. Escolha uma.`);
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
      if (!song) return false;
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
    async function songChanged() {
      const info = host.song();
      const token = ++loadToken;
      cancelSearch();
      say();
      paintResults([]);
      record = null;
      build(); // a letra anterior sai já, sem esperar o banco responder
      if (!info) { song = null; close(); return; }
      const guess = Model.guessSong(info);
      song = { key: Model.songKey(info), duration: info.duration };
      el.title.textContent = guess.title;
      el.artist.textContent = guess.artist;
      el.artist.hidden = !guess.artist;
      el.askTitle.value = guess.title;
      el.askArtist.value = guess.artist;
      el.askTitle.removeAttribute('aria-invalid');
      if (isOpen) setCover(info.thumbnail);
      const asked = song;
      const saved = await store.get(song.key).catch(() => null);
      if (token !== loadToken || song !== asked || record) return;
      if (saved && typeof saved.text === 'string') record = { ...saved, offset: Number(saved.offset) || 0 };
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
    function open() {
      if (isOpen || !song) return;
      isOpen = true;
      clearTimeout(closeTimer);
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
      cancelAnimationFrame(raf);
      clearTimeout(idleTimer);
      clearTimeout(freeTimer);
      cancelSearch();
      nodes.forEach(settle);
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
      closeTimer = setTimeout(() => { el.root.hidden = true; }, reduced() ? 0 : 280);
    }
    el.exit.addEventListener('click', () => close());
    el.root.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const stops = Array.from(el.root.querySelectorAll('button:not(:disabled), input:not(:disabled)'))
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

    return { open, close, songChanged, openFile, playbackChanged: wake, get isOpen() { return isOpen; }, get hasSong() { return Boolean(song); } };
  }

  return { create };
})();
