/* ═════════════════════════════════════════════════════════
   VARISPEED — velocidade de áudio sem preservação de pitch
   ═════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  /* ── lógica pura ──────────────────────────────────────
     core.js concentra formatação, conversão de velocidade,
     geometria de canvas/view e nome de arquivo. É testado por
     `node --test tests/` contra uma cópia literal das
     implementações que viviam aqui (tests/legacy-snapshot.js),
     então as funções abaixo são só invólucros que injetam
     cfg()/state. Não reimplementar nada aqui: mudar a regra
     em core.js mantém teste e app em sincronia.
     core.js precisa vir antes de app.js no index.html e estar
     listado em PUBLIC_FILES (server/main.py). */
  const Core = window.VarispeedCore;
  if (!Core) throw new Error('VARISPEED: core.js não carregou antes de app.js');

  const $ = (id) => document.getElementById(id);
  /* Controles apresentados em mais de uma área nascem sempre do componente
     oficial. Assim marcação, classes, SVGs e atributos não são mantidos em
     cópias manuais que podem divergir. */
  function cloneControl(source, slotId, cloneId) {
    if (!source) throw new Error(`VARISPEED: fonte ausente para ${cloneId}`);
    const clone = source.cloneNode(true);
    clone.id = cloneId;
    $(slotId).replaceChildren(clone);
    return clone;
  }

  const libraryPlay = cloneControl($('btnPlay'), 'libraryPlaySlot', 'libraryPlay');
  const libraryStop = cloneControl($('btnStop'), 'libraryStopSlot', 'libraryStop');
  const libraryLoop = cloneControl($('btnLoop'), 'libraryLoopSlot', 'libraryLoop');
  const libraryScrubGroup = document.querySelector('.transport > .transport__scrub').cloneNode(true);
  libraryScrubGroup.classList.add('library__transport-scrub');
  const libraryCurrent = libraryScrubGroup.querySelector('#tCur');
  const libraryScrub = libraryScrubGroup.querySelector('#scrub');
  const libraryTotal = libraryScrubGroup.querySelector('#tTot');
  libraryCurrent.id = 'libraryCurrent';
  libraryScrub.id = 'libraryScrub';
  libraryScrub.setAttribute('aria-label', 'Posição da música na Biblioteca');
  libraryTotal.id = 'libraryTotal';
  $('libraryScrubSlot').replaceChildren(libraryScrubGroup);
  const focusPlay = cloneControl($('btnPlay'), 'fPlaySlot', 'fPlay');
  const focusRateDown = cloneControl($('rateDown'), 'fRateDownSlot', 'fRateDown');
  const focusRateUp = cloneControl($('rateUp'), 'fRateUpSlot', 'fRateUp');
  const lyricsPlay = cloneControl($('btnPlay'), 'lPlaySlot', 'lPlay');
  const lyricsRateDown = cloneControl($('rateDown'), 'lRateDownSlot', 'lRateDown');
  const lyricsRateUp = cloneControl($('rateUp'), 'lRateUpSlot', 'lRateUp');
  const lyricsButtons = [$('btnLyrics'), cloneControl($('btnLyrics'), 'libraryLyricsSlot', 'libraryLyrics'), cloneControl($('btnLyrics'), 'fLyricsSlot', 'fLyrics')];
  const el = {
    root: document.documentElement, themeColor: $('themeColor'),
    file: $('file'), btnImport: $('btnImport'), btnEmptyImport: $('btnEmptyImport'),
    importMenu: $('importMenu'), importFile: $('importFile'), importLink: $('importLink'),
    importClose: $('importClose'),
    btnLibraryAdd: $('btnLibraryAdd'), libraryAddLabel: $('libraryAddLabel'),
    fileName: $('fileName'), fileMeta: $('fileMeta'),
    libraryTransport: $('libraryTransport'), libraryPlay, libraryStop,
    libraryLoop, libraryScrub,
    libraryCurrent, libraryTotal,
    scopeWrap: $('scopeWrap'), scope: $('scope'), rateGhost: $('rateGhost'),
    ruler: $('ruler'), wave: $('wave'), waveHost: $('waveHost'),
    canvasWrap: $('canvasWrap'), playhead: $('playhead'),
    empty: $('empty'), loading: $('loading'),
    posTime: $('posTime'), outTime: $('outTime'), rateTag: $('rateTag'),
    zoomIn: $('btnZoomIn'), zoomOut: $('btnZoomOut'), zoomTag: $('zoomTag'),
    btnPlay: $('btnPlay'), btnStop: $('btnStop'), btnLoop: $('btnLoop'),
    scrub: $('scrub'), tCur: $('tCur'), tTot: $('tTot'),
    vol: $('vol'), volTag: $('volTag'),
    rateInput: $('rateInput'), rateSlider: $('rateSlider'),
    rateUp: $('rateUp'), rateDown: $('rateDown'),
    presets: Array.from(document.querySelectorAll('.btn--preset')),
    rPitch: $('rPitch'), rDur: $('rDur'), rDelta: $('rDelta'),
    rOriginal: $('rOriginal'), rateError: $('rateError'),
    sName: $('sName'), sFormat: $('sFormat'), sRate: $('sRate'), sCh: $('sCh'),
    sourcePanel: $('sourcePanel'), sourceArtwork: $('sourceArtwork'), sourceArtworkImage: $('sourceArtworkImage'),
    mascot: document.querySelector('.hdr__mascot'), exportIcon: $('exportIcon'), emptyGhost: $('emptyGhost'),
    tape: $('tape'), tapeReelL: $('tapeReelL'), tapeReelR: $('tapeReelR'), tapePackL: $('tapePackL'), tapePackR: $('tapePackR'),
    sourceArtworkWashImage: $('sourceArtworkWashImage'), waveWashImage: $('waveWashImage'), sourceArtworkWashBloom: $('sourceArtworkWashBloom'),
    btnExport: $('btnExport'), exportLabel: $('exportLabel'),
    exportKind: $('exportKind'), exportName: $('exportName'), exportFormat: $('exportFormat'), exportProcessing: $('exportProcessing'),
    statusMsg: $('statusMsg'), statusDots: $('statusDots'), drop: $('drop'), dropLabel: $('dropLabel'), fTitle: $('fTitle'),
    rateUnit: document.querySelector('.rate__unit'),
    btnRegion: $('btnRegion'), btnMute: $('btnMute'), btnCompare: $('btnCompare'),
    reverb: $('reverb'), bass: $('bass'), spin: $('spin'), styles: $('styles'),
    rateEffect: $('rateEffect'), rateFill: $('rateFill'), rateOrigin: $('rateOrigin'),
    presetHost: document.querySelector('.presets'),
    ticks: document.querySelector('.ticks'),
    sbarItems: Array.from(document.querySelectorAll('.sbar__item')),
    /* apresentações do osciloscópio */
    focus: $('focus'), scopeFocus: $('scopeFocus'),
    fCur: $('fCur'), fTot: $('fTot'), fScrub: $('fScrub'), fRate: $('fRate'), fPlay: focusPlay,
    fRateUp: focusRateUp, fRateDown: focusRateDown, fExit: $('fExit'), fVisualizer: $('fVisualizer'),
    lPlay: lyricsPlay, lRateDown: lyricsRateDown, lRateUp: lyricsRateUp, lRate: $('lRate'),
    lScrub: $('lScrub'), lCur: $('lCur'), lTot: $('lTot'),
    libraryPrev: $('libraryPrev'), libraryNext: $('libraryNext'), libraryNow: $('libraryNow'),
    btnPop: $('btnPop'),
    /* importação por link */
    linkbar: $('linkbar'), url: $('url'),
    urlGo: $('btnUrlGo'), urlClose: $('btnUrlClose'), urlCancel: $('btnUrlCancel'),
    urlProg: $('urlProg'), urlDots: $('urlDots'), urlStage: $('urlStage'), urlPct: $('urlPct'),
    urlTrack: $('urlTrack'), urlFill: $('urlFill'), urlMsg: $('urlMsg'),
    urlAuthWrap: $('urlAuthWrap'), urlAuth: $('btnUrlAuth'), urlAuthHint: $('urlAuthHint'),
    urlPreview: $('urlPreview'), urlThumbWrap: $('urlThumbWrap'), urlThumb: $('urlThumb'),
    urlSource: $('urlSource'), urlTitle: $('urlTitle'), urlByline: $('urlByline'),
    urlDuration: $('urlDuration'), urlImport: $('btnUrlImport'),
  };

  /* Indicador de pontos ao lado do status: grade para processar (exportar),
     três pontos girando para ler e trazer (decodificar, baixar, importar). */
  const statusDots = window.Dots.mount(el.statusDots);
  const urlDots = window.Dots.mount(el.urlDots);

  const BUCKETS = 16384;
  const cfg = (k) => window.Settings.get(k);
  const rateMin = () => cfg('rate.min');
  const rateMax = () => cfg('rate.max');

  /* última velocidade — guardada fora do preset, é sessão, não ajuste */
  const RATE_KEY = 'tempo.lastRate';
  const readLastRate = () => {
    try { const a = window[['local', 'Storage'].join('')]; return parseFloat(a.getItem(RATE_KEY)); } catch (e) { return NaN; }
  };
  const writeLastRate = (v) => {
    try { window[['local', 'Storage'].join('')].setItem(RATE_KEY, String(v)); } catch (e) { /* sem persistência */ }
  };
  const clearLastRate = () => {
    try { window[['local', 'Storage'].join('')].removeItem(RATE_KEY); } catch (e) { /* sem persistência */ }
  };

  let lyrics = null; // tela de letras, criada mais abaixo
  const state = {
    audio: new Audio(),
    buffer: null,
    peaks: null,
    url: null,
    rate: 100,
    muted: false,
    reverb: 0,          // efeitos: 0 a 100
    bass: 0,
    spin: 0,
    region: null,       // trecho A-B em segundos de fonte: { start, end }
    regionStart: null,  // só o A marcado, esperando o B
    canM4a: false,      // o navegador codifica AAC
    comparing: false,   // ouvindo o original enquanto o botão está preso
    loop: false,
    zoom: 1,
    view: 0,            // início da janela visível, em segundos de fonte
    loaded: false,
    playing: false,
    scrubbing: false,
    exporting: false,
    focus: false,
    fScrubbing: false,
    meta: { name: '', size: 0, sampleRate: 0, channels: 0, duration: 0, thumbnail: '' },
  };

  state.audio.preload = 'auto';
  state.audio.preservesPitch = false;
  state.audio.mozPreservesPitch = false;
  state.audio.webkitPreservesPitch = false;

  /* Desligamento solicitado em Configurações: encerra também a reprodução e
     o AudioContext antes de o backend local finalizar. */
  // O servidor que reiniciou não lembra a sessão escolhida nas Configurações.
  document.addEventListener('varispeed:server-back', () => syncRemoteAuth());
  document.addEventListener('varispeed:shutdown', () => {
    try { state.audio.pause(); } catch (_) {}
    state.playing = false;
    window.MediaLibrary?.setPlaybackState(false);
    try { if (scope && scope.ac && scope.ac.state !== 'closed') scope.ac.close(); } catch (_) {}
  });

  /* ── formatação ─────────────────────────────────────── */
  const clamp = Core.clamp;

  /* formato conforme configuração: m:ss.cc, segundos ou amostras */
  const fmtTime = (s) => Core.fmtTime(s, {
    format: cfg('tl.format'),
    sampleRate: state.meta.sampleRate,
  });

  /* velocidade na unidade escolhida — o estado interno segue em % */
  const rateText = (v) => Core.rateText(v, cfg('rate.unit'));
  const rateSuffix = () => Core.rateSuffix(cfg('rate.unit'));
  const parseRate = (txt) => Core.parseRate(txt, cfg('rate.unit'));
  const fmtBytes = Core.fmtBytes;
  /* Status textual oficial do VARISPEED.
     A animação-base é a mesma da confirmação de exportação; estados
     persistentes usam a mesma entrada, mas ficam visíveis até a próxima
     atualização. Assim transporte, importação, erros/sucessos e eventos
     compartilham uma única linguagem de motion. */
  let tempTimer = 0;
  const status = (msg, opts = {}) => {
    clearTimeout(tempTimer);
    window.Motion.cancel(el.statusMsg);
    if (!cfg('motion.status')) {
      el.statusMsg.textContent = msg;
      return;
    }
    window.Motion.status(el.statusMsg, msg, Object.assign({
      persist: true,
      caret: false,
      intensity: 0.92,
    }, opts));
  };
  const afterTemp = () => { if (state.exporting) status('Renderizando saída offline'); };

  /* mesma mensagem sem animação: aparece, sustenta e some.
     Usado quando o efeito correspondente está desativado. */
  function plainTemp(text, lead, hold) {
    clearTimeout(tempTimer);
    window.Motion.cancel(el.statusMsg);
    el.statusMsg.textContent = `${lead || ''}${text}`;
    tempTimer = setTimeout(() => { el.statusMsg.textContent = ''; afterTemp(); }, hold);
  }

  /* Evento temporário padrão: mesma cadência da confirmação de exportação,
     variando apenas a sustentação quando o contexto pede mais/menos tempo. */
  const flash = (msg, opts = {}) => {
    if (!cfg('motion.status')) { plainTemp(msg, opts.lead || '', opts.hold || 1450); return; }
    clearTimeout(tempTimer);
    window.Motion.status(el.statusMsg, msg, Object.assign({
      onDone: afterTemp,
      hold: 1450,
      caret: cfg('motion.caret'),
    }, opts));
  };
  const motionSweep = () => cfg('motion.sweep') && !window.Motion.reduced();
  const dot = (s) => {
    el.scopeWrap.dataset.state = s;
    /* Até a primeira reprodução não há quadro para mostrar; o cabeçalho troca
       o ponto central do silêncio por um texto. */
    if (s === 'live') el.scopeWrap.dataset.heard = 'true';
  };

  /* REV 2: uma faixa carregada no editor não é necessariamente uma faixa da
     Biblioteca. Este rascunho conserva sua origem e seu Blob até que o usuário
     decida salvá-la (ou a preferência de inclusão automática faça isso). */
  let libraryDraft = null;
  let libraryAddBusy = false;
  let libraryViewOpen = false;
  let libraryTransportScrubbing = false;

  function syncScrubPosition(input, current, duration, locked = false) {
    if (locked) return;
    const progress = duration > 0 ? clamp(current / duration, 0, 1) : 0;
    input.value = String(progress * 1000);
    const speed = state.rate / 100;
    const spoken = `${Core.fmtClock(current / speed)} de ${Core.fmtClock(duration / speed)}`;
    if (input.getAttribute('aria-valuetext') !== spoken) input.setAttribute('aria-valuetext', spoken);
    if (input === el.fScrub || input === el.lScrub) setScrubFill(input); // só essas linhas usam --p
  }

  /* --p pinta a parte já tocada da linha (usado no modo foco). */
  function setScrubFill(input) {
    input.style.setProperty('--p', `${(Number(input.value) / Number(input.max || 1000)) * 100}%`);
  }

  function updateLibraryTransportPosition(current = state.audio.currentTime || 0) {
    if (!el.libraryScrub) return;
    const duration = state.meta.duration || 0;
    const rate = state.rate / 100;
    el.libraryCurrent.textContent = fmtTime(current / rate);
    el.libraryTotal.textContent = fmtTime(duration / rate);
    // Durante o arrasto só o marcador é da pessoa; o tempo acompanha.
    if (libraryTransportScrubbing) return;
    const progress = duration > 0 ? clamp(current / duration, 0, 1) : 0;
    syncScrubPosition(el.libraryScrub, current, duration);
    el.libraryScrub.style.setProperty('--seek-progress', `${(progress * 100).toFixed(3)}%`);
  }

  function syncLibraryTransport() {
    if (!el.libraryTransport) return;
    const visible = state.loaded && libraryViewOpen;
    el.libraryTransport.hidden = !visible;
    el.libraryPlay.disabled = !state.loaded;
    el.libraryStop.disabled = !state.loaded;
    el.libraryLoop.disabled = !state.loaded;
    el.libraryScrub.disabled = !state.loaded;
    el.libraryNow.textContent = state.meta.title || '';
    el.libraryNow.title = state.meta.title || '';
    el.libraryNow.setAttribute('aria-label', `Mostrar na lista: ${state.meta.title || ''}`);
    const canStep = visible && Boolean(window.MediaLibrary?.canStep);
    el.libraryPrev.disabled = !state.loaded;
    el.libraryNext.disabled = !canStep;

    const looping = state.loop;
    el.libraryLoop.setAttribute('aria-pressed', String(looping));
    el.libraryLoop.setAttribute('aria-label', looping ? 'Desativar repetição' : 'Ativar repetição');
    if (visible) updateLibraryTransportPosition();
  }

  function syncPlayControl(button, playing) {
    button.classList.toggle('is-playing', playing);
    button.setAttribute('aria-label', playing ? 'Pausar' : 'Reproduzir');
    button.title = playing ? 'Pausar (Espaço)' : 'Reproduzir (Espaço)';
  }

  const syncPlayback = () => {
    const playing = state.loaded && state.playing;
    [el.btnPlay, el.libraryPlay, el.fPlay, el.lPlay].forEach((button) => {
      button.disabled = !state.loaded;
      syncPlayControl(button, playing);
    });
    el.tape?.classList.toggle('is-playing', playing);
    el.tape?.classList.toggle('is-loaded', state.loaded);
    window.MediaLibrary?.setPlaybackState(state.playing);
    syncLibraryTransport();
    syncMediaPosition();
    restAudio();
    if (state.focus) focusWake();
    lyrics?.playbackChanged();
  };

  function libraryEntryNow() {
    if (!libraryDraft) return null;
    return {
      ...libraryDraft.entry,
      size: state.meta.size,
      duration: state.meta.duration,
      sampleRate: state.meta.sampleRate,
      channels: state.meta.channels,
      rate: state.rate,
      ...effectValues(),
      position: state.audio.currentTime || 0,
    };
  }

  function libraryMatch() {
    const entry = libraryEntryNow();
    return entry ? window.MediaLibrary?.find(entry) : null;
  }

  function syncLibraryAdd() {
    if (!el.btnLibraryAdd) return;
    const stored = libraryMatch();
    const canAdd = state.loaded && libraryDraft && !stored && !libraryViewOpen;
    el.btnLibraryAdd.hidden = !canAdd;
    el.btnLibraryAdd.disabled = libraryAddBusy;
    el.btnLibraryAdd.classList.toggle('is-busy', libraryAddBusy && motionSweep());
    if (libraryAddBusy) el.btnLibraryAdd.setAttribute('aria-busy', 'true');
    else el.btnLibraryAdd.removeAttribute('aria-busy');
    const label = libraryAddBusy ? 'Salvando na Biblioteca' : 'Salvar na Biblioteca';
    el.btnLibraryAdd.setAttribute('aria-label', label);
    el.btnLibraryAdd.title = label;
    el.libraryAddLabel.textContent = libraryAddBusy ? 'Salvando…' : 'Salvar na Biblioteca';
  }

  function setLibraryDraft(entry, blob) {
    libraryDraft = entry && blob instanceof Blob ? { entry: { ...entry }, blob } : null;
    const stored = libraryMatch();
    window.MediaLibrary?.setActive(stored ? stored.id : '');
    syncLibraryAdd();
  }

  function handleLibraryChange(currentItems = []) {
    if (libraryDraft?.entry?.id && !currentItems.some((item) => item.id === libraryDraft.entry.id)) {
      const { id, createdAt, lastOpenedAt, ...reAddable } = libraryDraft.entry;
      libraryDraft.entry = reAddable;
    }
    syncLibraryAdd();
    syncLibraryTransport();
  }

  async function addCurrentToLibrary({ automatic = false } = {}) {
    if (!libraryDraft || libraryAddBusy) return null;
    const existing = libraryMatch();
    if (existing) {
      window.MediaLibrary?.setActive(existing.id);
      syncLibraryAdd();
      return existing;
    }

    /* A gravação de um áudio grande demora, e dá tempo de abrir outra música.
       Se isso acontecer, o item salvo não pode virar o da música nova. */
    const draft = libraryDraft;
    libraryAddBusy = true;
    syncLibraryAdd();
    try {
      const item = await window.MediaLibrary?.record(libraryEntryNow(), draft.blob);
      if (item) {
        draft.entry = { ...item };
        if (libraryDraft === draft) window.MediaLibrary?.setActive(item.id);
        else window.MediaLibrary?.setActive(libraryMatch()?.id || '');
        // Sem o áudio guardado, o aviso do record() é o que precisa ficar na tela.
        if (!automatic && window.MediaLibrary.isStored(item.id)) flash(`Adicionada à Biblioteca: ${item.title}`);
      }
      return item || null;
    } finally {
      libraryAddBusy = false;
      syncLibraryAdd();
      if (libraryDraft && libraryDraft !== draft && cfg('library.autoAdd')) addCurrentToLibrary({ automatic: true });
    }
  }

  if (el.btnLibraryAdd) el.btnLibraryAdd.addEventListener('click', () => addCurrentToLibrary());

  /* ── tema ───────────────────────────────────────────── */
  let themeTimer = 0, themeFadeTimer = 0;
  function setTheme(t, animate = false) {
    const changing = animate && el.root.dataset.theme !== t;
    const soft = changing && !window.Motion.reduced();

    if (soft) {
      // interpolação das propriedades de cor + cross-dissolve dos canvases,
      // que não interpolam por serem pintados em pixels.
      el.root.classList.add('theme-anim');
      el.canvasWrap.classList.add('is-xfade');
      clearTimeout(themeTimer); clearTimeout(themeFadeTimer);
      themeFadeTimer = setTimeout(() => {
        el.canvasWrap.classList.remove('is-xfade');
      }, 130);
      themeTimer = setTimeout(() => el.root.classList.remove('theme-anim'), 320);
    }

    el.root.dataset.theme = t;
    if (el.themeColor) el.themeColor.content = t === 'light' ? '#ffffff' : '#000000';

    const repaint = () => {
      invalidateScopeColors();
      draw();
      repaintScope();
      window.MediaLibrary?.refreshStyles?.();
    };
    requestAnimationFrame(repaint);
    if (soft) setTimeout(repaint, 120);   // repinta no meio do cross-dissolve
  }
  /* o tema é um ajuste persistido e é alterado exclusivamente em Configurações. */
  const sysLight = window.matchMedia('(prefers-color-scheme: light)');
  const sysReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const resolveTheme = () => {
    const t = cfg('ui.theme');
    return t === 'system' ? (sysLight.matches ? 'light' : 'dark') : t;
  };
  setTheme(resolveTheme());
  sysLight.addEventListener('change', () => {
    if (cfg('ui.theme') === 'system') setTheme(resolveTheme(), true);
  });
  sysReduced.addEventListener('change', () => {
    if (cfg('motion.level') === 'system') applyAll();
  });

  /* ── canvas / hidpi ─────────────────────────────────── */
  const ctxW = el.wave.getContext('2d');
  const ctxR = el.ruler.getContext('2d');
  let W = 0, H = 0, RH = 0, canvasDpr = 0;
  let waveScaleX = 1;
  let resizeRaf = 0, resizeSettle = 0, dprMedia = null;

  /* REV 6 — DPR/zoom fracionário
     - não arredondar a geometria CSS antes de criar o bitmap;
     - usar a razão REAL backing-store/CSS como transform do contexto;
     - aceitar DPR até 3 (Windows 150% + browser 150% pode chegar a 2.25);
     - rearmar um matchMedia quando o DPR muda, inclusive ao mover a janela
       entre monitores com escalas diferentes. */
  const canvasDprNow = () => Core.dprClamp(window.devicePixelRatio);
  const sizeChanged = Core.sizeChanged;
  function setCanvasBitmap(canvas, ctx, cssW, cssH, dpr) {
    const { bw, bh, sx, sy } = Core.canvasScale(cssW, cssH, dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    return { sx, sy };
  }
  const snapDeviceX = (x) => Core.snapToDevice(x, waveScaleX);

  /*
     REV 3 — resize real

     A janela temporal (state.view/state.zoom), currentTime e estado de
     reprodução NÃO pertencem ao canvas. Resize só recalcula a geometria
     física dos alvos e repinta o estado já existente. Isso evita reset de
     zoom/posição ao redimensionar a janela, girar o aparelho ou mudar DPR.
  */
  function resize(force = false) {
    const dpr = canvasDprNow();
    const wRect = el.wave.getBoundingClientRect();
    const rRect = el.ruler.getBoundingClientRect();
    const nW = Math.max(1, wRect.width);
    const nH = Math.max(1, wRect.height);
    const nRH = Math.max(1, rRect.height);
    const changed = force || sizeChanged(nW, W) || sizeChanged(nH, H) ||
      sizeChanged(nRH, RH) || Math.abs(dpr - canvasDpr) > 0.0001;

    if (!changed) return false;

    W = nW; H = nH; RH = nRH; canvasDpr = dpr;
    const ws = setCanvasBitmap(el.wave, ctxW, W, H, dpr);
    setCanvasBitmap(el.ruler, ctxR, W, RH, dpr);
    waveScaleX = ws.sx;

    scopeResize();
    draw();
    movePlayhead();
    return true;
  }

  function scheduleResize({ settle = false } = {}) {
    if (!resizeRaf) {
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        resize();
      });
    }
    if (settle) {
      clearTimeout(resizeSettle);
      resizeSettle = setTimeout(() => resize(), 140);
    }
  }

  /* Observar os alvos diretamente é intencional: em alguns breakpoints a
     altura da régua muda enquanto o container total permanece igual. */
  const canvasRO = new ResizeObserver(() => scheduleResize());
  canvasRO.observe(el.wave);
  canvasRO.observe(el.ruler);
  canvasRO.observe(el.canvasWrap);

  /* ResizeObserver cobre layout; estes eventos cobrem rotação, zoom/DPR e
     mudanças da visual viewport causadas por barras do navegador mobile. */
  window.addEventListener('resize', () => scheduleResize({ settle: true }), { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => scheduleResize({ settle: true }), { passive: true });
  }
  window.addEventListener('orientationchange', () => {
    scheduleResize({ settle: true });
    setTimeout(() => scheduleResize(), 260);
  }, { passive: true });

  /* window.resize costuma disparar no zoom, mas não é garantido em toda troca
     de monitor/escala. Um media query armado com o DPR atual dispara assim que
     aquela resolução deixa de corresponder; em seguida ele é rearmado. */
  function armDprWatcher() {
    if (!window.matchMedia) return;
    if (dprMedia) {
      try { dprMedia.removeEventListener('change', onDprChange); } catch (_) {
        try { dprMedia.removeListener(onDprChange); } catch (_) {}
      }
    }
    const raw = Number(window.devicePixelRatio) || 1;
    dprMedia = window.matchMedia(`(resolution: ${raw}dppx)`);
    try { dprMedia.addEventListener('change', onDprChange, { once: true }); } catch (_) {
      try { dprMedia.addListener(onDprChange); } catch (_) {}
    }
  }
  function onDprChange() {
    armDprWatcher();
    scheduleResize({ settle: true });
  }
  armDprWatcher();

  const css = (n) => getComputedStyle(el.root).getPropertyValue(n).trim();

  /* ═══ osciloscópio ═══════════════════════════════════
     Uma única leitura do sinal real (MediaElementSource →
     Analyser → destino) alimenta várias apresentações: o
     osciloscópio do header, o Focus Mode e a janela
     independente. Nenhuma delas duplica áudio ou análise —
     todas recebem o mesmo quadro e apenas o desenham na
     própria escala.                                        */
  const scope = {
    ac: null, an: null, buf: null,
    splitter: null, leftAn: null, rightAn: null,
    leftBuf: null, rightBuf: null, lastStereo: null,
    t0: 0, last: 0,
  };
  const views = {
    inline: window.ScopeView.create(el.scope, { compactHorizontal: true }),
    focus: window.ScopeView.create(el.scopeFocus, { compactHorizontal: true, autoFit: true }),
  };
  const pop = { win: null, last: 0 };
  // Em file:// não existe origem para comparar; a janela é conferida por ela mesma.
  const POP_ORIGIN = window.location.protocol === 'file:' ? '*' : window.location.origin;

  const scopeWin = () => clamp(cfg('scope.window'), 64, (scope.buf ? scope.buf.length : 2048) - 2);
  const scopeState = () => el.scopeWrap.dataset.state || 'idle';
  const scopeOpts = () => ({
    visualizer: cfg('scope.visualizer'),
    gain: cfg('scope.gain'), mode: cfg('scope.mode'), smooth: cfg('scope.smooth'),
    vectorTrail: cfg('scope.vectorTrail'), vectorSize: cfg('scope.vectorSize'),
    vectorDensity: cfg('scope.vectorDensity'),
  });

  function scopeResize() {
    views.inline.resize();
    if (state.focus) views.focus.resize();
    repaintScope();
  }

  /* ── efeitos ──────────────────────────────────────────
     Caminho do som: graves, reverb e 8D, nesta ordem. A reprodução e a
     exportação montam os mesmos nós, para o arquivo sair como se ouviu. */
  const effects = { src: null, brake: null, nodes: null, out: null };
  const effectValues = () => ({ reverb: state.reverb, bass: state.bass, spin: state.spin });
  const hasEffects = () => Core.EFFECTS.some((name) => state[name] > 0);

  function effectNodes(ac) {
    const trim = ac.createGain(), bass = ac.createBiquadFilter();
    const dry = ac.createGain(), wet = ac.createGain(), mix = ac.createGain();
    const pan = ac.createStereoPanner(), depth = ac.createGain(), lfo = ac.createOscillator();
    bass.type = 'lowshelf';
    bass.frequency.value = Core.BASS_HZ;
    // Sempre dois canais: num sinal mono o 8D baixaria o volume.
    mix.channelCount = 2;
    mix.channelCountMode = 'explicit';
    lfo.frequency.value = 1 / Core.SPIN_SECONDS;
    trim.connect(bass);
    bass.connect(dry).connect(mix);
    wet.connect(mix);
    mix.connect(pan);
    lfo.connect(depth).connect(pan.pan);
    lfo.start();
    return { ac, input: trim, output: pan, trim, bass, dry, wet, depth, room: null, wired: false };
  }
  /* Resposta da sala. O eco só entra no caminho quando é usado. */
  function roomNode(ac) {
    const room = ac.createConvolver();
    const buffer = ac.createBuffer(2, Math.round(ac.sampleRate * Core.REVERB_SECONDS), ac.sampleRate);
    for (let c = 0; c < 2; c++) buffer.copyToChannel(Core.reverbImpulse(ac.sampleRate, c), c);
    room.buffer = buffer;
    return room;
  }
  function tuneEffects(nodes, values, { smooth = true } = {}) {
    const { dry, wet } = Core.reverbMix(values.reverb);
    const { boost, trim } = Core.bassMix(values.bass);
    const targets = [
      [nodes.dry.gain, dry], [nodes.wet.gain, wet],
      [nodes.trim.gain, trim], [nodes.bass.gain, boost],
      [nodes.depth.gain, Core.spinDepth(values.spin)],
    ];
    for (const [param, value] of targets) {
      if (smooth) param.setTargetAtTime(value, nodes.ac.currentTime, 0.04);
      else param.value = value;
    }
    if (values.reverb > 0 && !nodes.wired) {
      if (!nodes.room) {
        nodes.room = roomNode(nodes.ac);
        nodes.room.connect(nodes.wet);
      }
      nodes.bass.connect(nodes.room);
      nodes.wired = true;
    }
  }
  function applyEffects() {
    const { nodes } = effects;
    if (!nodes) return;
    tuneEffects(nodes, state.comparing ? { reverb: 0, bass: 0, spin: 0 } : effectValues());
    // Em zero, o reverb sai do caminho e não gasta processamento.
    if (state.reverb === 0 && nodes.wired) {
      nodes.bass.disconnect(nodes.room);
      nodes.wired = false;
    }
  }
  /* Clique duplo num controle volta ao valor de partida. */
  document.addEventListener('dblclick', (e) => {
    const { id } = e.target;
    if (Core.EFFECTS.includes(id)) setEffects({ [id]: 0 });
    else if (id === 'rateSlider') setRate(100);
    else if (volumes.some(({ range }) => range === e.target)) setVolume(100);
  });
  function setEffects(values = {}) {
    for (const name of Core.EFFECTS) {
      if (!(name in values)) continue;
      state[name] = Core.clamp(Math.round(values[name]) || 0, 0, 100);
      const input = el[name];
      input.value = String(state[name]);
      input.nextElementSibling.textContent = `${state[name]}%`;
      input.setAttribute('aria-valuetext', state[name] ? `${state[name]}%` : 'Desligado');
    }
    applyEffects();
    syncCompare();
    syncStyles();
    renderExportSummary();
    keepSettings();
  }
  const clearEffects = () => setEffects({ reverb: 0, bass: 0, spin: 0 });
  for (const name of Core.EFFECTS) el[name].addEventListener('input', () => setEffects({ [name]: +el[name].value }));

  /* Estilos: velocidade e efeitos de uma vez. O botão fica marcado enquanto os
     quatro ajustes forem os dele. */
  const styleRate = (style) => clamp(style.rate, rateMin(), rateMax());
  const styleButtons = Core.STYLES.map((style) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn--preset';
    button.textContent = style.name;
    button.addEventListener('click', () => {
      setRate(styleRate(style), { step: true });
      setEffects(style);
      flash(style.id === 'original' ? 'Sem ajustes' : `Estilo: ${style.name}`);
    });
    el.styles.append(button);
    return button;
  });
  function syncStyles() {
    Core.STYLES.forEach((style, i) => {
      const on = Math.abs(state.rate - styleRate(style)) < 0.001 && Core.EFFECTS.every((name) => state[name] === style[name]);
      styleButtons[i].classList.toggle('is-on', on);
      styleButtons[i].setAttribute('aria-pressed', String(on));
    });
  }

  function ensureGraph() {
    if (scope.an) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      const src = ac.createMediaElementSource(state.audio);
      const an = ac.createAnalyser();
      const splitter = ac.createChannelSplitter(2);
      const leftAn = ac.createAnalyser();
      const rightAn = ac.createAnalyser();
      const bandAn = ac.createAnalyser();
      an.fftSize = 2048;
      leftAn.fftSize = 2048;
      rightAn.fftSize = 2048;
      // Mais ágil que o comum, para a batida não se perder na média.
      bandAn.fftSize = 2048;
      bandAn.smoothingTimeConstant = 0.55;
      bandAn.minDecibels = -85;
      bandAn.maxDecibels = -10;
      // O freio vem antes dos efeitos: na pausa, o eco do reverb termina sozinho.
      const brakeGain = ac.createGain();
      const nodes = effectNodes(ac);
      src.connect(brakeGain).connect(nodes.input);
      nodes.output.connect(an);
      // O volume fica depois da análise: baixar o som não encolhe o desenho.
      const out = ac.createGain();
      out.gain.value = state.muted ? 0 : +el.vol.value / 100;
      an.connect(out).connect(ac.destination);
      nodes.output.connect(splitter);
      splitter.connect(leftAn, 0);
      splitter.connect(rightAn, 1);
      nodes.output.connect(bandAn);
      scope.ac = ac; scope.an = an;
      scope.buf = new Float32Array(an.fftSize);
      scope.splitter = splitter; scope.leftAn = leftAn; scope.rightAn = rightAn;
      scope.leftBuf = new Float32Array(leftAn.fftSize);
      scope.rightBuf = new Float32Array(rightAn.fftSize);
      scope.bins = new Uint8Array(an.frequencyBinCount);
      scope.bandAn = bandAn;
      Object.assign(effects, { src, brake: brakeGain, nodes, out });
      applyEffects();
      applyVolume();
      return true;
    } catch (e) { return false; }
  }

  // Desenhos que seguem as faixas e as batidas (Core.createEar).
  const HEARING = ['ridge', 'fluid', 'lake', 'flock'];
  scope.ear = Core.createEar();
  scope.sound = null;

  /* recorte da janela visível, alinhado por cruzamento de zero */
  function analyse() {
    if (!scope.an) return null;
    listen();
    if (cfg('scope.visualizer') === 'sand') {
      scope.an.getByteFrequencyData(scope.bins);
      return remember({ tone: Core.sandTone(scope.bins, scope.ac.sampleRate) });
    }
    if (HEARING.includes(cfg('scope.visualizer'))) {
      return remember({ sound: scope.sound });
    }
    if (cfg('scope.visualizer') === 'vectorscope' && scope.leftAn && scope.rightAn) {
      scope.leftAn.getFloatTimeDomainData(scope.leftBuf);
      scope.rightAn.getFloatTimeDomainData(scope.rightBuf);
      const win = scopeWin();
      const start = Math.max(0, Math.floor((scope.leftBuf.length - win) / 2));
      const stereo = {
        left: scope.leftBuf.subarray(start, start + win),
        right: scope.rightBuf.subarray(start, start + win),
      };
      steady(stereo.left, stereo.right);
      // Cópia do quadro: é ele que se redesenha com a música pausada.
      scope.lastStereo = { left: stereo.left.slice(), right: stereo.right.slice() };
      return remember({ samples: null, stereo });
    }
    const buf = scope.buf;
    scope.an.getFloatTimeDomainData(buf);
    const N = buf.length;
    const win = scopeWin();
    const limit = Math.max(0, N - win - 1);
    let trig = 0;
    if (cfg('scope.trigger')) {
      for (let i = 1; i < Math.min(limit || N, N >> 1); i++) {
        if (buf[i - 1] <= 0 && buf[i] > 0) { trig = i; break; }
      }
    }
    trig = clamp(trig, 0, limit);
    const samples = buf.subarray(trig, trig + win);
    steady(samples);
    return remember({ samples, stereo: null });
  }
  /* Escuta em qualquer visualização: quem troca de desenho com a música pausada vê
     o último som. Na parada de fita o som guardado fica, e só o passo diminui. */
  function listen() {
    if (brake.on && scope.sound) {
      scope.sound = { ...scope.sound, pace: clamp(state.audio.playbackRate / (brake.from || 1), 0, 1) };
      return;
    }
    scope.bandAn.getByteFrequencyData(scope.bins);
    scope.sound = scope.ear.hear(scope.bins, scope.ac.sampleRate, performance.now());
  }
  /* Na pausa o volume cai a zero. A figura mantém o tamanho que tinha, fica
     lenta junto com o som e congela, em vez de encolher até virar um ponto. */
  function steady(...parts) {
    let peak = 0;
    for (const part of parts) for (let i = 0; i < part.length; i += 2) peak = Math.max(peak, Math.abs(part[i]));
    if (!brake.on) { scope.peak = peak; return; }
    const by = peak > 0 ? clamp(scope.peak / peak, 1, 12) : 1;
    for (const part of parts) for (let i = 0; i < part.length; i++) part[i] *= by;
  }
  function remember(analysed) {
    scope.lastAnalysed = analysed;
    scope.lastAnalysedAt = performance.now();
    return analysed;
  }

  /* O sulco do disco sai da forma de onda, então existe também na pausa. */
  const GROOVE = { turns: 24, steps: 144 };
  /* O instante que a tela mostra. O tempo do áudio chega em passos desiguais: com
     zoom o marcador tremia vários pixels, e o disco também. O relógio da letra alisa;
     quem corta, busca ou exporta continua lendo o áudio direto. */
  let screenClock = window.LyricsOrbit.createClock();
  let screenAt = { at: -1, time: 0 };
  state.audio.addEventListener('seeking', () => { screenClock = window.LyricsOrbit.createClock(); screenAt.at = -1; });
  function shownTime() {
    const heard = state.audio.currentTime || 0;
    if (!state.playing) return heard;
    // A hora do quadro, igual para tudo que se desenha nele.
    const at = (document.timeline?.currentTime ?? performance.now()) / 1000;
    if (at !== screenAt.at) screenAt = { at, time: Math.min(screenClock(heard, at, state.audio.playbackRate, true), state.meta.duration || Infinity) };
    return screenAt.time;
  }
  function grooveNow() {
    if (cfg('scope.visualizer') !== 'disc' || !state.peaks) return null;
    const time = shownTime();
    return {
      ...GROOVE,
      levels: Core.grooveLevels(state.peaks, time, state.meta.duration, GROOVE.turns, GROOVE.steps),
      angle: ((time / Core.TURN_SECONDS) % 1) * Math.PI * 2,
    };
  }
  function scopeFrame(analysed, st, ts) {
    return {
      state: st, ts, t0: scope.t0, mediaKey: state.url || '',
      samples: analysed?.samples || null,
      stereo: analysed ? analysed.stereo || null
        : (cfg('scope.visualizer') === 'vectorscope' ? scope.lastStereo : null),
      tone: analysed?.tone || null,
      sound: HEARING.includes(cfg('scope.visualizer')) ? scope.sound : null,
      groove: grooveNow(),
      moved: st !== 'live',
    };
  }

  // Já quase em silêncio, a figura para antes que só reste ruído para desenhar.
  const drawState = () => (brake.on && effects.brake?.gain.value < 0.1 && scopeState() === 'live' ? 'ready' : scopeState());

  /* um quadro, três destinos */
  function pumpScope(ts) {
    const st = drawState();
    const on = cfg('scope.on');
    const frame = scopeFrame((on && st === 'live') ? analyse() : null, st, ts);
    const o = scopeOpts();
    if (on && !el.scopeWrap.hidden) views.inline.render(frame, o);
    if (state.focus) views.focus.render(frame, o);
  }

  /* Quadro da janela separada. Sai direto da resposta ao pedido dela, não do
     requestAnimationFrame desta janela: com o visualizador em tela cheia por
     cima, o navegador pausa a animação da janela principal (coberta), mas
     continua entregando mensagens e o áudio continua sendo analisado. */
  function sendPopFrame(ts) {
    if (!pop.win || pop.win.closed) return;
    if (!cfg('scope.on')) {
      try { pop.win.postMessage({ type: 'tempo:off' }, POP_ORIGIN); } catch (e) { /* janela fechando */ }
      return;
    }
    if (cfg('scope.fps') === '30' && ts - pop.last < 32) return;
    pop.last = ts;
    const st = drawState();
    // Reaproveita a análise do tick quando ela é recente: com a janela principal
    // visível, o mesmo quadro não é analisado duas vezes.
    const fresh = scope.lastAnalysed && performance.now() - scope.lastAnalysedAt < 12;
    const analysed = st === 'live' ? (fresh ? scope.lastAnalysed : analyse()) : null;
    const frame = scopeFrame(analysed, st, ts);
    // Parado, a janela só redesenha quando a posição ou o tipo muda.
    const still = [st, state.audio.currentTime, cfg('scope.visualizer'), state.url].join('|');
    frame.moved = still !== pop.still;
    pop.still = still;
    const o = scopeOpts();
    try {
      pop.win.postMessage({
        type: 'tempo:frame',
        ...frame,
        samples: frame.samples ? new Float32Array(frame.samples) : null,
        stereo: frame.stereo ? {
          left: new Float32Array(frame.stereo.left),
          right: new Float32Array(frame.stereo.right),
        } : null,
        gain: o.gain, mode: o.mode, smooth: o.smooth,
        visualizer: o.visualizer,
        vectorTrail: o.vectorTrail, vectorSize: o.vectorSize,
        vectorDensity: o.vectorDensity,
        theme: el.root.dataset.theme,
        title: state.meta.title || '',
      }, POP_ORIGIN);
    } catch (e) { /* janela fechando */ }
  }
  const repaintScope = () => pumpScope(performance.now());
  const invalidateScopeColors = () => {
    views.inline.invalidateColors();
    views.focus.invalidateColors();
  };

  /* ── peaks ────────────────────────────────────────────
     Uma hora de música leva mais de um segundo aqui. A conta cede a vez a cada
     poucos milésimos, e a tela continua se mexendo. */
  const breathe = () => new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  });
  async function computePeaks(buf, wanted = () => true) {
    let since = performance.now();
    const n = Math.min(BUCKETS, Math.max(512, buf.length));
    const step = buf.length / n;
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    const min = new Float32Array(n), max = new Float32Array(n);
    let top = 0;
    for (let i = 0; i < n; i++) {
      if ((i & 15) === 0 && performance.now() - since > 8) {
        await breathe();
        if (!wanted()) return null;
        since = performance.now();
      }
      const s0 = Math.floor(i * step), s1 = Math.min(buf.length, Math.floor((i + 1) * step));
      let lo = 1, hi = -1;
      for (let s = s0; s < s1; s++) {
        let v = 0;
        for (let c = 0; c < chans.length; c++) v += chans[c][s];
        v /= chans.length;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (s1 <= s0) { lo = 0; hi = 0; }
      min[i] = lo; max[i] = hi;
      top = Math.max(top, -lo, hi);
    }
    /* Música gravada baixo vira uma linha fina no meio. O desenho sobe até 4x
       para dar para se localizar; o áudio e o WAV não mudam. */
    const gain = top > 0.001 ? clamp(0.95 / top, 1, 4) : 1;
    return { min, max, n, step, gain };
  }

  /* Com muito zoom, os picos calculados para a música inteira são mais largos
     que as barras. Aí cada barra lê o áudio direto. A barra é sempre a mesma
     fatia da música, então andar com a janela só calcula as que entram. */
  const zoomPeaks = { key: '', bars: new Map() };
  function finePeak(bar, barDur) {
    const buf = state.buffer;
    const key = [state.url, state.zoom, W].join('|');
    if (zoomPeaks.key !== key || zoomPeaks.bars.size > 20000) {
      zoomPeaks.key = key;
      zoomPeaks.bars.clear();
    }
    const known = zoomPeaks.bars.get(bar);
    if (known !== undefined) return known;
    const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const s0 = Math.floor(bar * barDur * buf.sampleRate);
    const s1 = Math.min(buf.length, Math.max(s0 + 1, Math.floor((bar + 1) * barDur * buf.sampleRate)));
    let peak = 0;
    for (let s = s0; s < s1; s++) {
      let v = 0;
      for (let c = 0; c < chans.length; c++) v += chans[c][s];
      v = Math.abs(v / chans.length);
      if (v > peak) peak = v;
    }
    zoomPeaks.bars.set(bar, peak);
    return peak;
  }

  /* ── view helpers ───────────────────────────────────── */
  const viewDur = () => Core.viewDuration(state.meta.duration, state.zoom);
  function clampView() {
    state.view = Core.clampView(state.view, state.meta.duration, viewDur());
  }
  function centerOn(t) {
    state.view = t - viewDur() / 2;
    clampView();
  }
  /* régua em tempo de saída (padrão) ou em tempo da fonte */
  const rulerRate = () => (cfg('tl.ruler') === 'source' ? 1 : state.rate / 100);
  const srcToX = (t) => Core.srcToX(t, state.view, viewDur(), W);
  const xToSrc = (x) => Core.xToSrc(x, state.view, viewDur(), W);

  /* ── desenho ────────────────────────────────────────── */
  function draw() {
    drawRuler();
    drawWave();
  }

  const niceStep = Core.niceStep;

  function drawRuler() {
    ctxR.clearRect(0, 0, W, RH);
    if (!state.loaded) return;
    const r = rulerRate();
    const outStart = state.view / r;
    const outSpan = viewDur() / r;
    const step = niceStep(outSpan / Math.max(3, Math.floor(W / 88)));
    const cText3 = css('--text-3'), cGrid = css('--grid-major'), cAxis = css('--wave-axis');

    ctxR.fillStyle = cAxis;
    ctxR.fillRect(0, RH - 1, W, 1);

    ctxR.font = `500 11px ${css('--font-mono') || 'monospace'}`;
    ctxR.textBaseline = 'middle';

    let t = Math.ceil(outStart / step) * step;
    let lastRight = -Infinity;
    const sub = step / 5;
    let ts = Math.ceil(outStart / sub) * sub;
    ctxR.fillStyle = cGrid;
    for (; ts < outStart + outSpan; ts += sub) {
      const x = Math.round(((ts - outStart) / outSpan) * W);
      ctxR.fillRect(x, RH - 5, 1, 4);
    }
    for (; t < outStart + outSpan + 1e-9; t += step) {
      const x = Math.round(((t - outStart) / outSpan) * W);
      ctxR.fillStyle = cAxis;
      ctxR.fillRect(x, RH - 9, 1, 8);
      const label = fmtTime(Math.max(0, t));
      const wTxt = ctxR.measureText(label).width;
      const lx = Math.max(2, x + 5);
      if (lx + wTxt <= W - 3 && lx >= lastRight + 12) {
        ctxR.fillStyle = cText3;
        ctxR.fillText(label, lx, RH / 2 - 1);
        lastRight = lx + wTxt;
      }
    }
  }

  function drawWave() {
    ctxW.clearRect(0, 0, W, H);
    if (!state.loaded || !state.peaks) return;

    const mid = Math.round(H / 2) + 0.5;
    const amp = (H / 2) - 10;
    const r = rulerRate();
    const outStart = state.view / r;
    const outSpan = viewDur() / r;

    // grade vertical alinhada ao ruler
    const step = niceStep(outSpan / Math.max(3, Math.floor(W / 88)));
    ctxW.fillStyle = css('--grid');
    for (let t = Math.ceil(outStart / step) * step; t < outStart + outSpan; t += step) {
      const x = Math.round(((t - outStart) / outSpan) * W);
      ctxW.fillRect(x, 0, 1, H);
    }

    if (state.region) {
      const x0 = srcToX(state.region.start), x1 = srcToX(state.region.end);
      ctxW.fillStyle = css('--grid');
      ctxW.fillRect(x0, 0, x1 - x0, H);
    }

    // eixo central
    ctxW.fillStyle = css('--wave-axis');
    ctxW.fillRect(0, mid - 0.5, W, 1);

    const { min, max, n, gain } = state.peaks;
    const d = state.meta.duration;
    const playedX = srcToX(shownTime());
    const cWave = css('--wave'), cPlayed = css('--wave-played');

    /* Barras de 2 px com 1 px de respiro, simétricas ao eixo: a parte tocada
       acende e o que falta fica apagado, como uma fita que já passou.
       Ao carregar, waveReveal (0 a 1) passa uma frente suave da esquerda para
       a direita: perto dela as barras ainda estão crescendo e acendendo. */
    const BAR = 2, PITCH = 3;
    const revealing = waveReveal < 1;
    const front = waveReveal * (W + WAVE_FEATHER);
    const limit = revealing ? Math.min(W, front) : W;
    const fine = n / state.zoom < W / PITCH && state.peaks.step > 1;
    const barDur = (viewDur() / W) * PITCH;
    for (let bar = Math.floor(state.view / barDur + 1e-6); ; bar++) {
      const t0 = bar * barDur, t1 = t0 + barDur;
      const x = snapDeviceX(srcToX(t0));
      if (x >= limit) break;
      let i0 = Math.floor((t0 / d) * n), i1 = Math.ceil((t1 / d) * n);
      i0 = clamp(i0, 0, n - 1); i1 = clamp(i1, i0 + 1, n);
      let peak = fine ? finePeak(bar, barDur) : 0;
      if (!fine) for (let i = i0; i < i1; i++) peak = Math.max(peak, -min[i], max[i]);
      let half = Math.max(0.5, Math.min(1, peak * gain) * amp);
      if (revealing) {
        const k = clamp((front - x) / WAVE_FEATHER, 0, 1);
        const grow = 1 - (1 - k) ** 3;
        half = Math.max(0.5, half * grow);
        ctxW.globalAlpha = k;
      } else if (state.region) {
        // Fora do trecho a onda continua visível, mas recua.
        ctxW.globalAlpha = t1 > state.region.start && t0 < state.region.end ? 1 : 0.32;
      }
      ctxW.fillStyle = x + BAR / 2 < playedX ? cPlayed : cWave;
      ctxW.fillRect(x, mid - half, BAR, half * 2);
    }
    ctxW.globalAlpha = 1;
    drawRegionEdges();
  }

  /* Bordas do trecho, com a letra de cada ponto. */
  function drawRegionEdges() {
    const edges = state.region
      ? [['A', state.region.start], ['B', state.region.end]]
      : state.regionStart == null ? [] : [['A', state.regionStart]];
    if (!edges.length) return;
    ctxW.font = `600 11px ${css('--font-mono') || 'monospace'}`;
    ctxW.textBaseline = 'middle';
    for (const [label, t] of edges) {
      const x = Math.round(srcToX(t));
      if (x < -16 || x > W + 16) continue;
      const left = label === 'A' ? x : x - 16;
      ctxW.fillStyle = css('--text');
      ctxW.fillRect(label === 'A' ? x : x - 1, 0, 1, H);
      ctxW.fillRect(left, H - 16, 16, 16);
      ctxW.fillStyle = css('--text-inv');
      ctxW.textAlign = 'center';
      ctxW.fillText(label, left + 8, H - 7.5);
    }
    ctxW.textAlign = 'start';
  }

  /* Revelação da forma de onda ao carregar: mesma mola das transições, um
     pouco mais lenta, para a música "chegar" na tela. Com movimento reduzido
     a forma aparece inteira. */
  const WAVE_FEATHER = 160;
  let waveReveal = 1;
  let waveRevealSpring = null;
  function revealWave() {
    waveRevealSpring?.stop();
    waveRevealSpring = null;
    if (window.Motion.reduced()) { waveReveal = 1; drawWave(); return; }
    waveReveal = 0;
    waveRevealSpring = window.Motion.spring({
      from: 0, to: 1, stiffness: 46, velocity: 1.1,
      onUpdate: (p) => { waveReveal = clamp(p, 0, 1); drawWave(); },
      onDone: () => { waveReveal = 1; waveRevealSpring = null; drawWave(); },
    });
  }

  /* ── playhead ───────────────────────────────────────── */
  function movePlayhead() {
    if (!state.loaded) return;
    const x = srcToX(shownTime());
    const visible = x >= -1 && x <= W + 1;
    el.playhead.hidden = !visible;
    if (visible) el.playhead.style.transform = `translateX(${snapDeviceX(x)}px)`;
  }

  /* ── leituras numéricas ─────────────────────────────── */
  const PAGE_TITLE = document.title;
  function renderReadouts() {
    const r = state.rate / 100;
    const src = state.meta.duration || 0;
    const out = src / r;
    const st = 12 * Math.log2(r);
    el.rateTag.textContent = `${rateText(state.rate)}${cfg('rate.unit') === 'pct' ? '%' : ` ${rateSuffix()}`}`;
    el.rPitch.textContent = Math.abs(st) < 0.005 ? '0.00 st' : `${st > 0 ? '+' : '−'}${Math.abs(st).toFixed(2)} st`;
    el.rOriginal.textContent = fmtTime(src);
    el.rDur.textContent = fmtTime(out);
    const delta = out - src;
    el.rDelta.textContent = Math.abs(delta) < 0.005
      ? 'Mesma duração'
      : `${fmtTime(Math.abs(delta))} ${delta > 0 ? 'mais longo' : 'mais curto'}`;
    el.outTime.textContent = fmtTime(out);
    el.tTot.textContent = fmtTime(out);
    el.posTime.textContent = fmtTime((state.audio.currentTime || 0) / r);
    el.tCur.textContent = fmtTime((state.audio.currentTime || 0) / r);
    el.zoomTag.textContent = `${state.zoom.toFixed(1)}×`;
    /* o Focus Mode lê os mesmos valores, em escala reduzida */
    el.fRate.textContent = el.rateTag.textContent;
    el.lRate.textContent = el.rateTag.textContent;
    el.lTot.textContent = fmtTime(out);
    el.lCur.textContent = fmtTime((state.audio.currentTime || 0) / r);
    el.fTitle.textContent = state.loaded ? state.meta.title : '';
    document.title = state.loaded ? `${state.meta.title}, ${el.rateTag.textContent} | VARISPEED` : PAGE_TITLE;
    el.fTot.textContent = fmtTime(out);
    el.fCur.textContent = fmtTime((state.audio.currentTime || 0) / r);
    el.presets.forEach((b) => {
      const selected = Math.abs(+b.dataset.rate - state.rate) < 0.001;
      b.classList.toggle('is-on', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
    renderExportSummary();
    syncLibraryTransport();
  }

  /* contador de quadros — exposto no diagnóstico do painel */
  const perf = { fps: 0, frames: 0, mark: 0 };
  /* Quem rola a forma de onda com zoom quer olhar aquele ponto: a tela só volta
     a seguir a música alguns segundos depois, ou ao buscar uma posição. */
  const FREE_VIEW_MS = 4000;
  let freeViewUntil = 0;
  let restKey = '', paintedBar = -1, followAt = 0, followSpeed = 0, covered = false;

  function tick(ts) {
    ts = ts || performance.now();
    perf.frames++;
    if (ts - perf.mark >= 500) {
      perf.fps = Math.round((perf.frames * 1000) / (ts - perf.mark));
      perf.frames = 0; perf.mark = ts;
    }
    const sSt = el.scopeWrap.dataset.state;
    const minGap = cfg('scope.fps') === '30' ? 32 : 0;
    // Com a letra aberta, a visualização está coberta.
    const pumping = (sSt === 'live' || sSt === 'busy') && !lyrics?.isOpen;
    if (pumping && cfg('scope.on') && ts - scope.last >= minGap) {
      scope.last = ts;
      pumpScope(ts);
    }
    const cur = shownTime();
    /* Parado e sem nada novo na tela, não há o que escrever a cada quadro. */
    const key = [cur, state.rate, state.view, state.zoom, W, state.url, state.focus, lyrics?.isOpen, libraryViewOpen,
      state.scrubbing, state.fScrubbing, libraryTransportScrubbing].join('|');
    const resting = !state.playing && !brake.on && key === restKey;
    restKey = key;
    if (state.loaded && !resting) {
      const r = state.rate / 100;
      loopRegion();
      el.posTime.textContent = fmtTime(cur / r);
      el.tCur.textContent = fmtTime(cur / r);
      syncScrubPosition(el.scrub, cur, state.meta.duration, state.scrubbing);
      if (libraryViewOpen) updateLibraryTransportPosition(cur);
      // Coberta pela letra ou pela Biblioteca, a onda não desliza; na volta, já aparece no lugar.
      if (lyrics?.isOpen || libraryViewOpen) covered = true;
      if (state.playing && !(lyrics?.isOpen || libraryViewOpen) && state.zoom > 1 && waveGesture.id == null && ts > freeViewUntil) followMusic(ts, cur);
      else followAt = 0;
      movePlayhead();
      spinTape(ts, cur);
      // As barras têm 3 px: só redesenha quando a parte tocada chega na próxima.
      const bar = Math.floor(srcToX(cur) / 3);
      if (bar !== paintedBar) { paintedBar = bar; drawWave(); }
      if (state.focus) syncFocus(cur, r);
      if (lyrics?.isOpen) {
        el.lCur.textContent = fmtTime(cur / r);
        syncScrubPosition(el.lScrub, cur, state.meta.duration, state.fScrubbing);
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  /* Com zoom, a onda desliza junto com a música e o marcador fica perto do meio.
     Com movimento reduzido, a janela só muda quando o marcador chega na borda. */
  function followMusic(ts, cur) {
    const before = state.view;
    if (window.Motion.reduced()) {
      const x = srcToX(cur);
      if (x > W * 0.82 || x < W * 0.12) centerOn(cur);
    } else {
      if (!followAt) followSpeed = 0;
      const dt = followAt ? Math.min(0.1, (ts - followAt) / 1000) : 1 / 60;
      // A mola anda sempre um pouco atrás do alvo; mirar esse tanto à frente deixa
      // o marcador no meio.
      const ahead = (state.rate / 100) * Core.FOLLOW_LAG;
      const target = Core.clampView(cur - viewDur() / 2 + ahead, state.meta.duration, viewDur());
      const next = covered ? { view: target - ahead, speed: state.rate / 100 } : Core.followView({ view: state.view, speed: followSpeed }, target, dt);
      covered = false;
      state.view = next.view;
      followSpeed = next.speed;
      clampView();
    }
    followAt = ts;
    if (state.view !== before) draw();
  }

  /* ── fita ────────────────────────────────────────────
     Dois carretéis na barra de transporte. A fita passa do da esquerda para o
     da direita conforme a música avança, e cada um gira na velocidade real:
     como num cassete, a fita corre constante e o carretel menor gira mais
     rápido. Parados na pausa; sem giro com movimento reduzido. */
  const TAPE = { hub: 3.2, full: 8, angleL: 0, angleR: 0, last: 0 };
  function spinTape(ts, cur) {
    if (!el.tape) return;
    const progress = state.meta.duration ? clamp(cur / state.meta.duration, 0, 1) : 0;
    const area = TAPE.full ** 2 - TAPE.hub ** 2;
    const rL = Math.sqrt(TAPE.hub ** 2 + area * (1 - progress));
    const rR = Math.sqrt(TAPE.hub ** 2 + area * progress);
    el.tapePackL.setAttribute('r', rL.toFixed(2));
    el.tapePackR.setAttribute('r', rR.toFixed(2));
    // Um intervalo longo é uma pausa que acabou: o carretel parte de onde está.
    const gap = (ts - TAPE.last) / 1000;
    const dt = TAPE.last && gap < 0.1 ? gap : 0;
    TAPE.last = ts;
    if ((!state.playing && !brake.on) || window.Motion.reduced()) return;
    // 0,6 volta por segundo num carretel de raio 6 a 100%.
    const speed = 360 * 0.6 * 6 * (state.audio.playbackRate || state.rate / 100);
    TAPE.angleL = (TAPE.angleL + (speed / rL) * dt) % 360;
    TAPE.angleR = (TAPE.angleR + (speed / rR) * dt) % 360;
    el.tapeReelL.setAttribute('transform', `rotate(${TAPE.angleL.toFixed(1)} 12 10)`);
    el.tapeReelR.setAttribute('transform', `rotate(${TAPE.angleR.toFixed(1)} 34 10)`);
  }

  /* ── rate ───────────────────────────────────────────── */
  const RATE_SMOOTH_TAU_RATIO = 120 / 520;
  const RATE_SMOOTH_EPSILON = 0.0005;
  let rateSmoothFrame = 0;
  let rateSmoothTarget = 1;
  let rateSmoothLastAt = 0;
  let rateSmoothTargetAt = 0;
  let rateSmoothMs = 0;

  function writePlaybackRate(rate) {
    try { state.audio.playbackRate = rate; } catch (e) { /* noop */ }
  }

  function settlePlaybackRate(target = (state.comparing ? 100 : state.rate) / 100) {
    endBrake(target);
    if (rateSmoothFrame) cancelAnimationFrame(rateSmoothFrame);
    rateSmoothFrame = 0;
    rateSmoothTarget = target;
    rateSmoothLastAt = 0;
    writePlaybackRate(target);
  }

  function stepPlaybackRate(ts) {
    rateSmoothFrame = 0;
    if (!state.playing) {
      settlePlaybackRate(rateSmoothTarget);
      return;
    }

    const current = Number.isFinite(state.audio.playbackRate)
      ? state.audio.playbackRate
      : rateSmoothTarget;
    const elapsed = Math.max(0, ts - rateSmoothTargetAt);
    const delta = rateSmoothTarget - current;
    const duration = rateSmoothMs;
    // A curva vai até a diferença sumir ao ouvido; o tempo é só um limite. Cortar
    // antes fazia o tom dar um pequeno salto no fim.
    if (Math.abs(delta) <= RATE_SMOOTH_EPSILON || elapsed >= duration * 1.7) {
      writePlaybackRate(rateSmoothTarget);
      return;
    }

    const dt = Math.min(48, Math.max(0, ts - rateSmoothLastAt));
    const tau = Math.max(1, duration * RATE_SMOOTH_TAU_RATIO);
    const blend = 1 - Math.exp(-dt / tau);
    writePlaybackRate(current + delta * blend);
    rateSmoothLastAt = ts;
    rateSmoothFrame = requestAnimationFrame(stepPlaybackRate);
  }

  function smoothPlaybackRate(target, ms = Math.max(0, Number(cfg('rate.smoothing')) || 0)) {
    // Durante a parada, a velocidade nova só vale quando a música voltar.
    if (brake.on) return;
    rateSmoothTarget = target;
    rateSmoothTargetAt = performance.now();
    rateSmoothMs = ms;
    if (!state.playing || document.hidden || !(ms > 0)) {
      settlePlaybackRate(target);
      return;
    }
    if (!rateSmoothFrame) {
      rateSmoothLastAt = rateSmoothTargetAt;
      rateSmoothFrame = requestAnimationFrame(stepPlaybackRate);
    }
  }

  function setRate(v, opts = {}) {
    // Três casas: com uma só, +1 semitom (105,946%) virava 105,9% e mostrava +0.99.
    const val = clamp(Math.round(v * 1000) / 1000, rateMin(), rateMax());
    const prev = state.rate;
    if (state.comparing) compare(false);
    state.rate = val;
    if (cfg('load.rememberRate')) writeLastRate(val);
    state.audio.preservesPitch = false;
    state.audio.mozPreservesPitch = false;
    state.audio.webkitPreservesPitch = false;
    smoothPlaybackRate(val / 100);
    if (!opts.fromInput) {
      el.rateInput.value = rateText(val);
      clearRateError();
    }
    el.rateSlider.value = String(Core.rateToTrack(val, rateMin(), rateMax()));
    el.rateSlider.setAttribute('aria-valuetext', `${rateText(val)} ${rateSuffix()}`);
    syncRateTrack();
    if (val === 100 && prev !== 100) pulse(el.rateOrigin.parentElement, 'is-snap');
    // microinteração: só em passos discretos, nunca em arraste contínuo
    if (opts.step && val !== prev && cfg('motion.rateTick')) {
      tickRateValue(rateText(prev), rateText(val), val - prev);
    }
    syncCompare();
    syncStyles();
    renderReadouts();
    draw();
    syncMediaPosition();
    keepSettings();
  }

  /* O trilho marca o 100% e pinta a distância até a velocidade atual; a frase
     diz o efeito no tom, que é a regra central do VARISPEED. */
  function syncRateTrack() {
    const lo = rateMin(), hi = rateMax(), val = state.rate;
    const origin = clamp(Core.rateToTrack(100, lo, hi), 0, 100);
    const current = Core.rateToTrack(val, lo, hi);
    el.rateOrigin.style.left = `${origin}%`;
    el.rateFill.style.left = `${Math.min(origin, current)}%`;
    el.rateFill.style.width = `${Math.abs(current - origin)}%`;
    el.rateEffect.textContent = val === 100 ? 'Original' : (val < 100 ? 'Mais lento e mais grave' : 'Mais rápido e mais agudo');
    el.rateInput.style.setProperty('--rate-chars', String(Math.max(3, el.rateInput.value.length)));
  }

  /* Reinicia uma animação curta de CSS (encaixe, gato, exportação). */
  function pulse(node, cls) {
    if (!node || window.Motion.reduced()) return;
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
    node.addEventListener('animationend', () => node.classList.remove(cls), { once: true });
  }

  /* Forma de onda fantasma do editor vazio: barras fixas, desenhadas uma vez,
     que respiram em onda pelo CSS. */
  (function buildEmptyGhost() {
    if (!el.emptyGhost) return;
    const bars = 72;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < bars; i++) {
      const x = i / (bars - 1);
      const envelope = Math.sin(Math.PI * x) ** 0.7;
      const texture = 0.55 + 0.45 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.43));
      const bar = document.createElement('span');
      bar.style.setProperty('--h', (0.08 + envelope * texture * 0.92).toFixed(3));
      bar.style.setProperty('--i', String(i));
      frag.appendChild(bar);
    }
    el.emptyGhost.appendChild(frag);
  })();

  function tickRateValue(prev, next, delta) {
    el.rateGhost.hidden = false;
    el.rateInput.classList.add('is-ghosted');
    window.Motion.digitTick(el.rateGhost, prev, next, delta, () => {
      el.rateInput.classList.remove('is-ghosted');
      el.rateGhost.hidden = true;
      el.rateGhost.textContent = '';
    });
  }

  /* passo dos botões e teclas; Shift multiplica por cinco */
  const rateStep = (big) => parseFloat(cfg('rate.step')) * (big ? 5 : 1);

  // O slider guarda a posição no trilho, de 0 a 100. Ao arrastar, perto do
  // original ele encaixa em 100%, como um detente.
  let rateDragging = false;
  el.rateSlider.addEventListener('pointerdown', () => { rateDragging = true; });
  for (const type of ['pointerup', 'pointercancel', 'change', 'blur']) el.rateSlider.addEventListener(type, () => { rateDragging = false; });
  el.rateSlider.addEventListener('input', () => {
    const lo = rateMin(), hi = rateMax(), at = +el.rateSlider.value;
    const origin = Core.rateToTrack(100, lo, hi);
    if (rateDragging) {
      setRate(Math.abs(at - origin) <= 1.5 ? 100 : Math.round(Core.trackToRate(at, lo, hi) * 2) / 2);
      return;
    }
    // Leitor de tela: passo curto, sem encaixe e com pelo menos 0,5 de avanço.
    const from = Core.rateToTrack(state.rate, lo, hi), next = Math.round(Core.trackToRate(at, lo, hi) * 2) / 2;
    setRate(Math.abs(next - state.rate) >= 0.5 ? next : state.rate + Math.sign(at - from) * 0.5);
  });
  // Pelo teclado as setas andam na velocidade, de 0,5 em 0,5, e não na posição.
  el.rateSlider.addEventListener('keydown', (e) => {
    const by = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5, PageUp: 10, PageDown: -10 }[e.key];
    const next = by ? state.rate + by : e.key === 'Home' ? rateMin() : e.key === 'End' ? rateMax() : null;
    if (next == null || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    setRate(next);
  });
  el.rateInput.addEventListener('input', () => {
    clearRateError();
    const num = parseRate(el.rateInput.value);
    if (Number.isFinite(num) && num >= rateMin() && num <= rateMax()) setRate(num, { fromInput: true });
  });
  function clearRateError() {
    el.rateInput.removeAttribute('aria-invalid');
    el.rateError.hidden = true;
    el.rateError.textContent = '';
  }
  function commitRateInput() {
    // Só passar pelo campo não muda nada: o texto é arredondado, a velocidade não.
    if (el.rateInput.value === rateText(state.rate)) { clearRateError(); return true; }
    const num = parseRate(el.rateInput.value);
    if (!Number.isFinite(num) || num < rateMin() || num > rateMax()) {
      const unit = rateSuffix();
      el.rateInput.setAttribute('aria-invalid', 'true');
      el.rateError.textContent = `Digite uma velocidade entre ${rateText(rateMin())} ${unit} e ${rateText(rateMax())} ${unit}.`;
      el.rateError.hidden = false;
      return false;
    }
    setRate(num);
    return true;
  }
  el.rateInput.addEventListener('blur', commitRateInput);
  el.rateInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commitRateInput()) el.rateInput.blur();
    }
    if (e.key === 'ArrowUp') { e.preventDefault(); setRate(state.rate + rateStep(e.shiftKey)); }
    if (e.key === 'ArrowDown') { e.preventDefault(); setRate(state.rate - rateStep(e.shiftKey)); }
  });
  function bindRateStep(button, direction) {
    button.addEventListener('click', () => setRate(
      state.rate + direction * rateStep(false),
      { step: true },
    ));
  }
  [[el.rateUp, 1], [el.rateDown, -1], [el.fRateUp, 1], [el.fRateDown, -1], [el.lRateUp, 1], [el.lRateDown, -1]]
    .forEach(([button, direction]) => bindRateStep(button, direction));

  /* limites, marcas e presets vêm da configuração — reconstruídos ao mudar */
  const presetLabel = (v) => Core.presetLabel(v, cfg('rate.unit'));

  function buildPresets() {
    // Sempre em ordem crescente, como o slider; a ordem digitada fica nas Configurações.
    const list = Core.parsePresets(cfg('rate.presets'), rateMin(), rateMax()).sort((a, b) => a - b);
    el.presetHost.textContent = '';
    el.presets = list.map((v, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--preset mono';
      b.dataset.rate = String(v);
      b.textContent = presetLabel(v);
      b.title = `${v}% (${i + 1})`;
      b.addEventListener('click', () => setRate(v, { step: true }));
      el.presetHost.appendChild(b);
      return b;
    });
  }

  function applyRateBounds() {
    const lo = rateMin(), hi = rateMax();
    el.rateUnit.textContent = rateSuffix();
    el.rateInput.setAttribute('aria-label', `Velocidade em ${{ pct: 'porcentagem', mult: 'multiplicador', st: 'semitons' }[cfg('rate.unit')]}`);
    // marcas em valores redondos, posicionadas onde realmente caem
    const marks = Core.rateMarks(lo, hi);
    el.ticks.textContent = '';
    marks.forEach((m) => {
      const s = document.createElement('span');
      s.textContent = presetLabel(m);
      s.style.left = `${Core.rateToTrack(m, lo, hi)}%`;
      if (m === 100) s.classList.add('is-origin');
      el.ticks.appendChild(s);
    });
    buildPresets();
    setRate(clamp(state.rate, lo, hi));
  }

  /* ── volume ───────────────────────────────────────────
     O mesmo controle aparece no editor, na Biblioteca, no modo foco e na letra. */
  const VOLUME_KEY = 'tempo.volume';
  const volumeGroups = [document.querySelector('.transport > .transport__group--end')];
  for (const [slot, prefix] of [['libraryVolumeSlot', 'library'], ['fVolumeSlot', 'f'], ['lVolumeSlot', 'l']]) {
    const copy = volumeGroups[0].cloneNode(true);
    copy.querySelectorAll('[id]').forEach((node) => { node.id = `${prefix}-${node.id}`; });
    $(slot).replaceChildren(copy);
    volumeGroups.push(copy);
  }
  const volumes = volumeGroups.map((group) => ({
    group, range: group.querySelector('input'), mute: group.querySelector('button'), tag: group.querySelector('.kv__v'),
  }));
  function applyVolume() {
    const level = +el.vol.value / 100;
    // Sem Web Audio, o volume é o do próprio elemento.
    state.audio.volume = effects.out ? 1 : level;
    state.audio.muted = !effects.out && state.muted;
    effects.out?.gain.setTargetAtTime(state.muted ? 0 : level, scope.ac.currentTime, 0.015);
  }
  function syncVolume() {
    const level = Math.round(+el.vol.value);
    const { muted } = state;
    applyVolume();
    for (const { range, mute, tag } of volumes) {
      range.value = String(level);
      range.setAttribute('aria-valuetext', muted ? 'Mudo' : `${level}%`);
      tag.textContent = muted ? 'Mudo' : String(level);
      mute.setAttribute('aria-pressed', String(muted));
      mute.title = muted ? 'Voltar o som (M)' : 'Silenciar (M)';
    }
  }
  function setVolume(level) {
    el.vol.value = String(clamp(Math.round(level), 0, 100));
    state.muted = false;
    syncVolume();
    try { localStorage.setItem(VOLUME_KEY, el.vol.value); } catch (_) { /* sem persistência */ }
  }
  const nudgeVolume = (by) => {
    setVolume(+el.vol.value + by);
    flash(`Volume em ${el.vol.value}`);
  };
  const toggleMute = () => {
    state.muted = !state.muted;
    syncVolume();
    flash(state.muted ? 'Som desligado' : 'Som ligado');
  };
  let volumeWheel = 0, volumeWheelAt = 0, volumeWheelWay = 0;
  for (const { group, range, mute } of volumes) {
    range.addEventListener('input', () => setVolume(+range.value));
    mute.addEventListener('click', toggleMute);
    group.addEventListener('wheel', (e) => {
      if (e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      /* 5 pontos por clique da roda; no touchpad os passos pequenos se somam. O
         primeiro passo vale inteiro: há mouses que mandam só 4 pixels por clique. */
      const moved = Core.wheelPixels(e), way = Math.sign(moved);
      const fresh = e.timeStamp - volumeWheelAt > 150 || way !== volumeWheelWay;
      volumeWheelWay = way;
      volumeWheelAt = e.timeStamp;
      volumeWheel = fresh ? way * Math.max(100, Math.abs(moved)) : volumeWheel + moved;
      const steps = Math.trunc(volumeWheel / 100);
      volumeWheel -= steps * 100;
      if (steps) setVolume(+el.vol.value - clamp(steps, -4, 4) * 5);
    }, { passive: false });
  }
  try {
    const saved = parseInt(localStorage.getItem(VOLUME_KEY), 10);
    if (saved >= 0 && saved <= 100) el.vol.value = String(saved);
  } catch (_) { /* sem persistência */ }
  syncVolume();

  /* ── transporte ─────────────────────────────────────── */
  function play({ spinUp = true } = {}) {
    if (!state.loaded) return;
    ensureGraph();
    if (scope.ac && scope.ac.state === 'suspended') scope.ac.resume();
    // Parada em cima do B ou no fim do arquivo, a reprodução recomeça no A.
    if (state.region && (state.audio.ended || Math.abs(state.audio.currentTime - state.region.end) < 0.05)) {
      state.audio.currentTime = state.region.start;
    }
    // No meio da parada, a música volta a ganhar velocidade de onde está.
    const midBrake = brake.on;
    const speed = state.audio.playbackRate;
    if (midBrake) releaseBrake();
    const target = (state.comparing ? 100 : state.rate) / 100;
    const resumed = midBrake || (state.audio.currentTime > 0.05 && !state.audio.ended && state.audio.paused);
    const glide = spinUp && resumed && !state.comparing && !document.hidden && cfg('rate.tapeStop');
    settlePlaybackRate(target);
    fadeIn(glide ? 0.12 : 0.02);
    // O estado muda já no comando: um segundo toque logo em seguida pausa.
    state.playing = true;
    if (glide) {
      writePlaybackRate(midBrake ? speed : Math.max(MIN_MEDIA_RATE, target * 0.4));
      smoothPlaybackRate(target, SPIN_UP_MS);
    }
    syncPlayback();
    dot('live');
    flash('Reproduzindo');
    state.audio.play().catch((err) => {
      if (err && err.name === 'AbortError') return; // pausado antes de começar
      state.playing = false;
      syncPlayback();
      dot('ready');
      status('Falha na reprodução');
    });
  }
  /* Tecla de mídia, fone ou o próprio navegador podem tocar e pausar por fora. */
  state.audio.addEventListener('pause', () => {
    if (state.playing && state.audio.paused && !state.audio.ended) pause({ hard: true });
  });
  state.audio.addEventListener('play', () => {
    if (!state.playing && !state.audio.paused && !brake.on) play();
  });
  /* O arquivo original pode sair do lugar com a música tocando: pendrive
     removido, arquivo apagado ou editado. O navegador dá erro ou fica esperando
     para sempre. Guardada na Biblioteca, a música continua pela cópia, do mesmo
     ponto; sem cópia, ela para e a pessoa fica sabendo. */
  const STUCK_MS = 3000;
  let rescuedUrl = '';
  let stuckTimer = 0;
  async function rescuePlayback() {
    const { url, playing } = state;
    const at = state.audio.currentTime || 0;
    pause({ hard: true, silent: true });
    const id = url !== rescuedUrl && libraryMatch()?.id;
    const copy = id && window.MediaLibrary.isStored(id) ? await window.MediaLibrary.media(id) : null;
    if (url !== state.url) return; // já é outra música
    if (!copy) {
      status('O arquivo desta música não responde. Ele pode ter sido movido ou apagado. Importe de novo');
      return;
    }
    URL.revokeObjectURL(state.url);
    state.url = rescuedUrl = URL.createObjectURL(copy);
    state.audio.src = state.url;
    state.audio.currentTime = at;
    settlePlaybackRate();
    if (playing) play({ spinUp: false });
  }
  state.audio.addEventListener('error', () => { if (state.loaded && state.audio.error) rescuePlayback(); });
  state.audio.addEventListener('waiting', () => {
    clearTimeout(stuckTimer);
    const { url } = state;
    stuckTimer = setTimeout(() => {
      if (state.playing && url === state.url && state.audio.readyState < 3) rescuePlayback();
    }, STUCK_MS);
  });
  /* Pausada por um tempo, a saída de som é liberada. Aberta, ela gasta bateria
     e impede o computador de entrar em repouso. */
  const REST_MS = 30_000;
  let restTimer = 0;
  function restAudio() {
    clearTimeout(restTimer);
    if (!scope.ac || state.playing) return;
    restTimer = setTimeout(() => {
      if (!state.playing && !brake.on && scope.ac.state === 'running') scope.ac.suspend();
    }, REST_MS);
  }
  /* ── parada de fita ───────────────────────────────────
     Ao pausar, a velocidade e o volume caem juntos até o silêncio, e só então o
     áudio para. A interface já mostra a pausa. Com a parada desligada, sobra um
     volume que cai em poucos milésimos, para a pausa não estalar. */
  const QUICK_FADE_MS = 45;
  const SPIN_UP_MS = 420;
  const MIN_MEDIA_RATE = 0.0625; // abaixo disso os navegadores recusam a velocidade
  const brake = { on: false, slow: false, frame: 0, guard: 0, from: 1, at: 0, ms: 0, then: null };

  function startBrake(ms, slow, then = null) {
    cancelAnimationFrame(brake.frame);
    clearTimeout(brake.guard);
    if (rateSmoothFrame) cancelAnimationFrame(rateSmoothFrame);
    rateSmoothFrame = 0;
    Object.assign(brake, { on: true, slow, ms, then, from: state.audio.playbackRate, at: performance.now() });
    if (effects.brake) {
      const { gain } = effects.brake;
      const now = scope.ac.currentTime, level = gain.value;
      const curve = Float32Array.from({ length: 65 }, (_, i) => level * (slow ? Core.tapeBrake(i / 64).gain : 1 - i / 64));
      gain.cancelScheduledValues(now);
      try { gain.setValueCurveAtTime(curve, now, ms / 1000); } catch (_) { gain.setTargetAtTime(0, now, ms / 4000); }
    }
    if (slow) brake.frame = requestAnimationFrame(stepBrake);
    // Com a janela coberta os quadros param; o relógio garante o fim.
    brake.guard = setTimeout(() => endBrake(), ms + 30);
  }
  function stepBrake(ts) {
    const { rate } = Core.tapeBrake((ts - brake.at) / brake.ms);
    writePlaybackRate(Math.max(MIN_MEDIA_RATE, brake.from * rate));
    brake.frame = requestAnimationFrame(stepBrake);
  }
  function releaseBrake() {
    cancelAnimationFrame(brake.frame);
    clearTimeout(brake.guard);
    const { then } = brake;
    Object.assign(brake, { on: false, frame: 0, guard: 0, then: null });
    return then;
  }
  function endBrake(target = state.rate / 100) {
    if (!brake.on) return;
    const then = releaseBrake();
    state.audio.pause();
    writePlaybackRate(target);
    // A queda pode passar um pouco do B; o trecho continua valendo.
    if (state.region && regionArmed && state.audio.currentTime >= state.region.end) state.audio.currentTime = state.region.start;
    then?.();
    if (!state.playing && scopeState() === 'live') dot('ready');
    drawWave();
    repaintScope();
  }
  function fadeIn(seconds) {
    if (!effects.brake) return;
    const { gain } = effects.brake;
    const now = scope.ac.currentTime, level = state.audio.paused ? 0 : gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(level, now);
    gain.linearRampToValueAtTime(1, now + seconds);
  }
  // Com a aba escondida os quadros param, e a mudança ficaria no meio do caminho.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    endBrake();
    if (rateSmoothFrame) settlePlaybackRate(rateSmoothTarget);
  });

  /* hard: para na hora (fim da música, troca de arquivo). quick: sem parada de
     fita. then: o que fazer quando o som acabar. */
  function pause({ hard = false, quick = false, silent = false, then = null } = {}) {
    const wasPlaying = state.playing;
    if (!wasPlaying && brake.on && !hard && !quick) return;
    compareStarted = false;
    compare(false);
    state.playing = false;
    const sounding = (wasPlaying || brake.on) && !state.audio.paused && !state.audio.ended;
    const slow = !quick && Boolean(cfg('rate.tapeStop'));
    if (!hard && sounding && !document.hidden) {
      startBrake(slow ? cfg('rate.tapeStopMs') : QUICK_FADE_MS, slow, then);
    } else {
      state.audio.pause();
      settlePlaybackRate();
      then?.();
      dot('ready');
    }
    syncPlayback();
    if (!silent) flash('Pausado');
    drawWave();
    repaintScope();
  }
  /* Botão de comparação: enquanto está preso, toca a 100% e sem efeitos. */
  function syncCompare() {
    el.btnCompare.disabled = !state.loaded || (state.rate === 100 && !hasEffects());
    el.btnCompare.setAttribute('aria-pressed', String(state.comparing));
  }
  // Estava pausado quando a comparação começou: ao soltar, volta a pausar.
  let compareStarted = false, compareAt = 0, compareFrom = 0;
  function compare(on) {
    if (on === state.comparing || (on && el.btnCompare.disabled)) return;
    state.comparing = on;
    // Troca quase imediata: com a transição longa, um toque curto nunca chegava ao original.
    smoothPlaybackRate(on ? 1 : state.rate / 100, 80);
    applyEffects();
    syncCompare();
    if (on) {
      compareStarted = !state.playing;
      compareFrom = state.audio.currentTime;
      if (compareStarted) play();
      compareAt = performance.now();
      flash('Ouvindo o original');
      return;
    }
    const tapped = performance.now() - compareAt < 300;
    // Volta ao ponto de partida, para comparar sempre o mesmo pedaço.
    if (compareStarted) pause({ quick: true, then: () => seek(compareFrom) });
    if (tapped) flash('Segure para continuar ouvindo o original');
    else if (state.playing) flash('Reproduzindo');
  }
  el.btnCompare.addEventListener('pointerdown', (e) => { if (e.button === 0) compare(true); });
  el.btnCompare.addEventListener('contextmenu', (e) => e.preventDefault());
  el.btnCompare.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    compare(true);
  });
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, () => compare(false));
  window.addEventListener('keyup', (e) => { if ([' ', 'Enter', 'o', 'O'].includes(e.key)) compare(false); });

  const toggle = () => (state.playing ? pause() : play());
  [el.btnPlay, el.libraryPlay, el.fPlay, el.lPlay].forEach((button) => button.addEventListener('click', toggle));
  const stop = () => {
    // Com um trecho marcado, o primeiro Parar volta ao A e o segundo, ao começo.
    const from = state.region?.start || 0;
    const target = state.audio.currentTime > from + 0.05 ? from : 0;
    const rewind = () => {
      if (!target) state.view = 0;
      seek(target);
    };
    pause({ quick: true, then: rewind });
    flash('Parado');
  };
  [el.btnStop, el.libraryStop].forEach((button) => button.addEventListener('click', stop));
  // Com um trecho marcado quem repete é ele; o loop do navegador voltaria ao zero.
  const syncLoop = () => { state.audio.loop = state.loop && !state.region; };
  const toggleLoop = () => {
    const on = state.loop;
    [el.btnLoop, el.libraryLoop].forEach((button) => {
      button.setAttribute('aria-pressed', String(!on));
      button.setAttribute('aria-label', !on ? 'Desativar repetição' : 'Ativar repetição');
    });
    state.loop = !on;
    syncLoop();
    flash(!on ? 'Repetição ativa' : 'Repetição inativa');
  };
  [el.btnLoop, el.libraryLoop].forEach((button) => button.addEventListener('click', toggleLoop));
  const dragging = () => state.scrubbing || state.fScrubbing || libraryTransportScrubbing || waveGesture.id != null;
  // Arrastar até o fim não encerra: quem decide é onde a pessoa solta.
  const dragDone = () => { if (state.playing && state.audio.ended && !dragging()) songEnded(); };
  function songEnded() {
    if (state.playing && dragging()) return;
    if (state.playing && state.region && (regionArmed || state.loop)) {
      state.audio.currentTime = state.region.start;
      play({ spinUp: false });
      return;
    }
    const finished = state.playing;
    pause({ hard: true });
    // Ouvindo pela Biblioteca, a próxima da lista começa sozinha. Com um link
    // sendo importado ela espera: trocar de música cancelaria a importação.
    if (finished && libraryViewOpen && cfg('library.autoNext') && !linkUI.busy) window.MediaLibrary?.playNext({ auto: true });
  }
  state.audio.addEventListener('ended', songEnded);

  /* Anterior e próxima: na Biblioteca e nas teclas de mídia. Depois de alguns
     segundos de música, Anterior volta ao começo dela. */
  const nextTrack = () => window.MediaLibrary?.playNext();
  function previousTrack() {
    if (!state.loaded) return;
    const start = state.region ? state.region.start : 0;
    if ((state.audio.currentTime - start) / (state.rate / 100) > 3 || !window.MediaLibrary?.canStep) seek(start);
    else window.MediaLibrary.playPrevious();
  }
  el.libraryPrev.addEventListener('click', previousTrack);
  el.libraryNext.addEventListener('click', nextTrack);
  el.libraryNow.addEventListener('click', () => window.MediaLibrary?.reveal());

  /* ── trecho A-B ───────────────────────────────────────
     Com A e B marcados, o trecho se repete e é o que a exportação grava. Quem
     pula para depois do B ouve o resto da música: só volta ao A quem passa pelo
     B tocando. */
  let regionArmed = false;
  function loopRegion() {
    // No fim do arquivo quem volta ao A é o ended, que também retoma o som.
    if (!state.region || state.audio.ended) return;
    // Na parada de fita, quem volta ao A é o fim da queda (endBrake).
    if (brake.on) return;
    const cur = state.audio.currentTime;
    if (cur < state.region.end) { regionArmed = true; return; }
    if (state.playing && regionArmed && !dragging()) {
      state.audio.currentTime = state.region.start;
    }
    regionArmed = false;
  }
  // Com a janela coberta o requestAnimationFrame para; o áudio continua avisando.
  state.audio.addEventListener('timeupdate', loopRegion);

  function setRegion(next, start = null) {
    state.region = next;
    state.regionStart = next ? null : start;
    regionArmed = false;
    syncLoop();
    const mode = next ? 'on' : start == null ? 'off' : 'start';
    const label = { off: 'Marcar o início do trecho', start: 'Marcar o fim do trecho', on: 'Remover o trecho' }[mode];
    el.btnRegion.dataset.region = mode;
    el.btnRegion.title = `${label} (${{ off: 'A', start: 'B', on: 'X' }[mode]})`;
    el.btnRegion.setAttribute('aria-label', label);
    drawWave();
    renderExportSummary();
  }
  const outTimeText = (t) => fmtTime(t / rulerRate());
  function announceRegion() {
    if (state.region) flash(`Trecho de ${outTimeText(state.region.start)} a ${outTimeText(state.region.end)}`, { hold: 2600 });
    else if (state.regionStart != null) flash(`Início do trecho em ${outTimeText(state.regionStart)}. Marque o fim`, { hold: 2600 });
  }
  function markRegionStart() {
    if (!state.loaded) return;
    const cur = state.audio.currentTime || 0;
    const next = state.region && cur < state.region.end ? Core.region(cur, state.region.end, state.meta.duration) : null;
    setRegion(next, cur);
    announceRegion();
  }
  function markRegionEnd() {
    if (!state.loaded) return;
    const cur = state.audio.currentTime || 0;
    const next = Core.region(state.region ? state.region.start : state.regionStart ?? 0, cur, state.meta.duration);
    if (!next) { flash('O fim do trecho precisa ficar depois do início'); return; }
    setRegion(next);
    seek(next.start);
    announceRegion();
  }
  function clearRegion() {
    if (!state.region && state.regionStart == null) return;
    setRegion(null);
    flash('Trecho removido');
  }
  el.btnRegion.addEventListener('click', () => {
    if (state.region) clearRegion();
    else if (state.regionStart == null) markRegionStart();
    else markRegionEnd();
  });

  /* ── scrub ──────────────────────────────────────────── */
  const seek = (t, { follow = true } = {}) => {
    endBrake(); // buscar durante a parada encerra a queda
    state.audio.currentTime = clamp(t, 0, state.meta.duration);
    regionArmed = Boolean(state.region) && t < state.region.end;
    // Quem arrastou até o fim e voltou continua ouvindo.
    if (state.playing && state.audio.paused && t < state.meta.duration) state.audio.play().catch(() => {});
    freeViewUntil = 0;
    if (follow && state.zoom > 1) centerOn(state.audio.currentTime);
    draw(); movePlayhead(); renderReadouts();
    if (!state.playing) repaintScope();
    syncMediaPosition();
  };
  function bindScrub(input, { onStart, onEnd, onInput }) {
    if (onStart) input.addEventListener('pointerdown', onStart);
    if (onEnd) {
      ['pointerup', 'pointercancel', 'lostpointercapture', 'change', 'blur']
        .forEach((type) => input.addEventListener(type, onEnd));
    }
    input.addEventListener('input', () => onInput(+input.value / 1000));
  }
  bindScrub(el.scrub, {
    onStart: () => { state.scrubbing = true; },
    onEnd: () => { state.scrubbing = false; dragDone(); },
    onInput: (progress) => seek(progress * state.meta.duration),
  });
  bindScrub(el.libraryScrub, {
    onStart: () => { libraryTransportScrubbing = true; },
    onEnd: () => {
      libraryTransportScrubbing = false;
      updateLibraryTransportPosition();
      dragDone();
    },
    onInput: (rawProgress) => {
      const progress = clamp(rawProgress, 0, 1);
      el.libraryScrub.style.setProperty('--seek-progress', `${(progress * 100).toFixed(3)}%`);
      seek(progress * state.meta.duration);
    },
  });
  for (const input of [el.fScrub, el.lScrub]) {
    input.addEventListener('input', () => setScrubFill(input));
    bindScrub(input, {
      onStart: () => { state.fScrubbing = true; },
      onEnd: () => { state.fScrubbing = false; dragDone(); },
      onInput: (progress) => { if (state.loaded) seek(progress * state.meta.duration); },
    });
  }

  /* ── clique / arraste na waveform ─────────────────────
     Mouse continua imediato. Em touch/pen, um toque curto busca a posição;
     arraste horizontal entra em scrub depois de um pequeno limiar. Movimento
     vertical fica livre para o scroll da página (touch-action: pan-y), evitando
     seeks acidentais quando o usuário só queria rolar a interface. */
  function pointerSeek(e) {
    const rect = el.wave.getBoundingClientRect();
    if (!rect.width) return;
    /* W pode ser fracionário em zoom/Windows scaling. Converter do espaço CSS
       observado pelo PointerEvent para o espaço lógico usado pelo canvas evita
       erro acumulado de seek perto do fim da waveform. */
    // Sem recentralizar: mover a janela trocaria o tempo que está sob o cursor.
    seek(xToSrc(Core.pointerToLogical(e.clientX, rect.left, rect.width, W)), { follow: false });
  }

  const waveGesture = {
    id: null, pointerType: '', startX: 0, startY: 0,
    lastX: 0, lastY: 0, dragging: false, target: null,
    anchor: null, // ponto fixo do trecho enquanto a outra borda acompanha o mouse
  };
  const EDGE_SLOP = 6;
  const pointerTime = (e) => {
    const rect = el.wave.getBoundingClientRect();
    return clamp(xToSrc(Core.pointerToLogical(e.clientX, rect.left, rect.width || 1, W)), 0, state.meta.duration);
  };
  /* Mouse sobre uma borda do trecho: devolve a borda oposta, que fica parada. */
  function regionAnchorAt(e) {
    if (!state.region) return null;
    const x = e.clientX - el.wave.getBoundingClientRect().left;
    if (Math.abs(x - srcToX(state.region.end)) <= EDGE_SLOP) return state.region.start;
    if (Math.abs(x - srcToX(state.region.start)) <= EDGE_SLOP) return state.region.end;
    return null;
  }
  const TOUCH_SLOP = 8;

  function waveGestureReset() {
    const target = waveGesture.target;
    const id = waveGesture.id;
    waveGesture.id = null;
    waveGesture.pointerType = '';
    waveGesture.dragging = false;
    waveGesture.target = null;
    waveGesture.anchor = null;
    if (target && id != null && target.hasPointerCapture && target.hasPointerCapture(id)) {
      try { target.releasePointerCapture(id); } catch (_) {}
    }
    if (id != null) dragDone();
  }

  function wavePointerDown(e) {
    if (!state.loaded || waveGesture.id != null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    waveGesture.id = e.pointerId;
    waveGesture.pointerType = e.pointerType || 'mouse';
    waveGesture.startX = waveGesture.lastX = e.clientX;
    waveGesture.startY = waveGesture.lastY = e.clientY;
    waveGesture.dragging = waveGesture.pointerType === 'mouse';
    waveGesture.target = e.currentTarget;

    if (waveGesture.dragging) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
      waveGesture.anchor = e.shiftKey ? pointerTime(e) : regionAnchorAt(e);
      if (waveGesture.anchor == null) pointerSeek(e);
    }
  }

  function wavePointerMove(e) {
    if (waveGesture.id == null && e.pointerType === 'mouse' && state.loaded) {
      e.currentTarget.style.cursor = regionAnchorAt(e) == null ? '' : 'ew-resize';
    }
    if (e.pointerId !== waveGesture.id) return;
    waveGesture.lastX = e.clientX;
    waveGesture.lastY = e.clientY;

    if (!waveGesture.dragging) {
      const dx = e.clientX - waveGesture.startX;
      const dy = e.clientY - waveGesture.startY;
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax < TOUCH_SLOP && ay < TOUCH_SLOP) return;
      if (ay > ax) return; // gesto vertical pertence ao scroll nativo
      waveGesture.dragging = true;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
    }

    if (e.cancelable) e.preventDefault();
    if (waveGesture.anchor != null) {
      const next = Core.region(waveGesture.anchor, pointerTime(e), state.meta.duration);
      if (next) setRegion(next);
      return;
    }
    pointerSeek(e);
  }

  function wavePointerUp(e) {
    if (e.pointerId !== waveGesture.id) return;
    const dx = e.clientX - waveGesture.startX;
    const dy = e.clientY - waveGesture.startY;
    const wasTap = !waveGesture.dragging && Math.hypot(dx, dy) <= TOUCH_SLOP;
    if (wasTap) pointerSeek(e);
    if (waveGesture.anchor != null && state.region) {
      const cur = state.audio.currentTime;
      if (cur < state.region.start || cur >= state.region.end) seek(state.region.start);
      announceRegion();
    }
    waveGestureReset();
  }

  function wavePointerCancel(e) {
    if (e.pointerId === waveGesture.id) waveGestureReset();
  }

  [el.wave, el.ruler].forEach((target) => {
    target.addEventListener('pointerdown', wavePointerDown);
    target.addEventListener('pointermove', wavePointerMove);
    target.addEventListener('pointerup', wavePointerUp);
    target.addEventListener('pointercancel', wavePointerCancel);
    target.addEventListener('lostpointercapture', (e) => {
      if (e.pointerId === waveGesture.id && waveGesture.dragging) waveGestureReset();
    });
  });

  /* ── zoom ───────────────────────────────────────────── */
  function setZoom(z, atX = null) {
    const cur = atX == null ? state.audio.currentTime || 0 : xToSrc(atX);
    state.zoom = clamp(z, 1, 64);
    if (state.zoom === 1) state.view = 0;
    else if (atX == null) centerOn(cur);
    else {
      // Com a roda, o tempo sob o cursor fica parado.
      state.view = cur - (atX / W) * viewDur();
      freeViewUntil = performance.now() + FREE_VIEW_MS;
    }
    clampView();
    draw(); movePlayhead(); renderReadouts();
  }
  el.zoomIn.addEventListener('click', () => setZoom(state.zoom * 2));
  el.zoomOut.addEventListener('click', () => setZoom(state.zoom / 2));
  el.wave.addEventListener('wheel', (e) => {
    if (!state.loaded) return;
    if (e.ctrlKey || e.metaKey || cfg('tl.wheelZoom')) {
      e.preventDefault();
      const rect = el.wave.getBoundingClientRect();
      if (!e.deltaY) return;
      setZoom(state.zoom * Core.wheelZoom(e), Core.pointerToLogical(e.clientX, rect.left, rect.width, W));
    } else if (state.zoom > 1) {
      e.preventDefault();
      freeViewUntil = performance.now() + FREE_VIEW_MS;
      state.view += (e.deltaX || e.deltaY) * (viewDur() / W);
      clampView(); draw(); movePlayhead();
    }
  }, { passive: false });

  /* ── carregamento ───────────────────────────────────── */
  el.file.addEventListener('change', (e) => {
    const f = e.target.files[0];
    /* Limpar imediatamente permite escolher o mesmo arquivo novamente — útil
       após falha de decode ou quando o usuário quer recarregar a mesma faixa. */
    e.target.value = '';
    if (f) load(f);
  });

  const TEXT_FIELD = 'input:not([type="range"]), textarea, select, [contenteditable="true"]';
  /* Colar ou soltar um link em qualquer lugar abre a barra já analisando. */
  function openLink(text) {
    const url = window.RemoteImport?.find(text);
    if (!url || linkUI.busy) return false;
    if (state.focus) focusOff();
    window.Settings.close();
    window.MediaLibrary?.hide();
    linkOpen(true);
    linkResetPreview();
    el.url.value = url;
    analyzeUrl(url);
    return true;
  }
  document.addEventListener('paste', (e) => {
    if (dialogOpen()) return;
    if (e.target instanceof Element && e.target.closest(`${TEXT_FIELD}, #cfg, .modal, .library-tutorial`)) return;
    if (openLink(e.clipboardData?.getData('text/plain'))) e.preventDefault();
  });

  // Uma capa do próprio app arrastada não é um link nem um arquivo para importar.
  document.addEventListener('dragstart', (e) => { if (e.target instanceof HTMLImageElement) e.preventDefault(); });
  let dragDepth = 0;
  const dragHasFiles = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files');
  // Um link arrastado do navegador também vale; nos campos de texto o navegador cuida.
  const dragWelcome = (e) => dragHasFiles(e)
    || (Array.from(e.dataTransfer?.types || []).includes('text/uri-list') && !e.target?.closest?.(TEXT_FIELD));
  window.addEventListener('dragenter', (e) => {
    if (!dragWelcome(e)) return;
    e.preventDefault(); dragDepth++;
    el.dropLabel.textContent = !dragHasFiles(e) ? 'Solte para importar o link' : libraryViewOpen ? 'Solte para salvar na Biblioteca' : state.loaded ? 'Solte para trocar de música' : 'Solte para carregar';
    el.drop.hidden = false;
  });
  window.addEventListener('dragover', (e) => { if (dragWelcome(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    if (!dragWelcome(e) && dragDepth === 0) return;
    if (--dragDepth <= 0) { dragDepth = 0; el.drop.hidden = true; }
  });
  window.addEventListener('drop', (e) => {
    if (!dragWelcome(e)) return;
    e.preventDefault(); dragDepth = 0; el.drop.hidden = true;
    if (!dragHasFiles(e)) { openLink(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')); return; }
    const { files } = e.dataTransfer;
    const f = files[0];
    if (f && /\.lrc$/i.test(f.name)) { dropLyrics(f); return; }
    if (f) load(f).then(async (done) => {
      if (done && libraryViewOpen) await addCurrentToLibrary();
      if (done && files.length > 1) status(`Um arquivo por vez. Só ${f.name} foi aberto`);
    });
  });

  /* um arquivo local e um link resolvido chegam aqui do mesmo jeito:
     bytes, um nome e um tamanho. Nada além disso é diferente.

     REV 5: a troca de mídia é transacional. Uma importação nova recebe um
     token de intenção; decodificações antigas não podem sobrescrever uma ação
     mais recente e um arquivo inválido nunca desmonta a faixa já carregada. */
  let mediaIntent = 0;
  let activeDecodeIntent = 0;
  const nextMediaIntent = () => ++mediaIntent;

  function syncSourceArtwork(thumbnail = '', title = '') {
    const src = String(thumbnail || '').trim();
    el.sourceArtwork.hidden = !src;
    el.sourceArtwork.classList.remove('has-image');
    setArtworkReady(false);

    if (!src) {
      el.sourceArtworkImage.alt = '';
      el.sourceArtworkImage.dataset.src = '';
      el.sourceArtworkImage.removeAttribute('src');
      el.sourceArtworkWashImage.removeAttribute('src');
      el.sourceArtworkWashBloom.removeAttribute('src');
      el.waveWashImage.removeAttribute('src');
      return;
    }

    el.sourceArtworkImage.alt = `Capa de ${title || 'música'}`;
    if (el.sourceArtworkImage.dataset.src !== src) {
      el.sourceArtworkImage.dataset.src = src;
      el.sourceArtworkImage.src = src;
      el.sourceArtworkWashImage.src = src;
      el.sourceArtworkWashBloom.src = src;
      el.waveWashImage.src = src;
    } else if (el.sourceArtworkImage.complete && el.sourceArtworkImage.naturalWidth > 0) {
      el.sourceArtwork.classList.add('has-image');
      setArtworkReady(true);
    }
  }

  /* A capa carregada acende o blur do Arquivo original e, bem de leve, o
     fundo da forma de onda: o editor ganha a mesma cor da Biblioteca. */
  function setArtworkReady(on) {
    el.sourcePanel.classList.toggle('has-artwork', on);
    el.waveHost.classList.toggle('has-artwork', on);
  }

  el.sourceArtworkImage.addEventListener('load', () => {
    if (!el.sourceArtworkImage.dataset.src) return;
    el.sourceArtwork.classList.add('has-image');
    setArtworkReady(true);
  });
  el.sourceArtworkImage.addEventListener('error', () => {
    el.sourceArtwork.classList.remove('has-image');
    setArtworkReady(false);
    el.sourceArtwork.hidden = true;
  });

  /* Música ouvida até o fim recomeça do início na próxima vez. */
  const savedPosition = () => {
    const at = state.audio.currentTime || 0;
    return at > state.meta.duration - 1 ? 0 : at;
  };
  /* Guarda os ajustes e a posição da música da Biblioteca que está aberta. */
  let keepTimer = 0;
  function keepSettings() {
    clearTimeout(keepTimer);
    const { url } = state;
    const id = window.MediaLibrary?.activeId;
    if (!id || !url) return;
    keepTimer = setTimeout(() => {
      if (url === state.url && id === window.MediaLibrary.activeId) saveActiveState();
    }, 500);
  }
  function saveActiveState() {
    if (!state.loaded) return;
    window.MediaLibrary?.updateActive({
      rate: state.rate,
      ...effectValues(),
      position: savedPosition(),
    });
  }

  /* Decodifica na taxa do arquivo. Sem ela, o navegador converteria tudo para a
     taxa da placa de som e “Igual à fonte” exportaria outra coisa. */
  async function decodeAudio(bytes) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const rate = Core.fileSampleRate(bytes);
    let ac = null;
    if (rate && OAC) {
      try { ac = new OAC(1, 1, rate); } catch (_) { /* taxa que o navegador não aceita */ }
    }
    if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)();
    try {
      // decodeAudioData consome o buffer; bytes não é usado depois, então não
      // há por que copiar o arquivo inteiro (a cópia dobrava a memória).
      return await ac.decodeAudioData(bytes);
    } finally {
      ac.close?.();
    }
  }

  /* Trocar de música fecha a tela da letra, e o vídeo em geração iria junto. */
  const videoHolds = () => Boolean(lyrics?.refuse('a música'));
  const videoDone = async () => { while (lyrics?.busy) await new Promise((ok) => setTimeout(ok, 400)); };

  /* Horas de áudio viram gigabytes de memória, e o navegador fecha a aba sem
     avisar. Quem decide é a pessoa, antes do download ou da decodificação. */
  async function longAudioOk(seconds) {
    const bytes = Core.pcmBytes(seconds);
    return bytes <= Core.LONG_AUDIO_BYTES || modalApi().confirm({
      eyebrow: 'Importar',
      title: 'Áudio muito longo',
      message: `São ${Core.fmtClock(seconds)} de áudio, que ocupam cerca de ${fmtBytes(bytes)} de memória depois de abertos. Se faltar memória, o navegador fecha a página.`,
      confirmLabel: 'Abrir mesmo assim',
    });
  }
  const PROBE_BYTES = 20 * 1024 * 1024; // abaixo disso nem voz a 24 kbps chega ao limite
  function probeDuration(blob) {
    if (blob.size < PROBE_BYTES) return Promise.resolve(0);
    return new Promise((done) => {
      const probe = new Audio();
      const url = URL.createObjectURL(blob);
      const end = () => {
        clearTimeout(timer);
        const seconds = Number.isFinite(probe.duration) ? probe.duration : 0;
        probe.removeAttribute('src');
        URL.revokeObjectURL(url);
        done(seconds);
      };
      const timer = setTimeout(end, 4000);
      probe.onloadedmetadata = probe.onerror = end;
      probe.preload = 'metadata';
      probe.src = url;
    });
  }

  async function load(file, libraryEntry = null) {
    if (videoHolds()) return false;
    if (!/^audio\//.test(file.type) && !/\.(wav|mp3|flac|ogg|m4a|aac|opus|webm)$/i.test(file.name)) {
      status('Formato não suportado'); return false;
    }
    /* Drag/drop também pode acontecer enquanto yt-dlp está trabalhando. A nova
       escolha local é explícita, então cancela a aquisição remota anterior. */
    if (linkUI.busy) linkAbort();
    cancelLibraryDownload();
    /* Já está na Biblioteca: abre com a velocidade, os efeitos e a posição de lá.
       Sem isso, os ajustes de agora seriam gravados por cima dos salvos. */
    if (!libraryEntry) saveActiveState(); // pode ser a mesma que está tocando
    const saved = libraryEntry ? null : window.MediaLibrary?.find({
      sourceType: 'local', fileName: file.name, size: file.size, lastModified: file.lastModified,
    });
    if (saved) return openLibraryMedia({ item: saved, blob: file });
    const intent = nextMediaIntent();
    if (!await longAudioOk(await probeDuration(file))) return false;
    if (intent !== mediaIntent) return null;
    const done = await ingest(file, file.name, file.size, intent);
    if (done === true) {
      /* O estado “Importado” pertence à mídia remota atualmente carregada, não
         ao histórico da sessão. Ao trocar para arquivo local, a URL anterior
         volta a poder ser importada. */
      linkUI.importedUrl = null;
      linkSyncImportButton();
      const entry = {
        ...(libraryEntry || {}),
        title: libraryEntry?.title || file.name.replace(/\.[^.]+$/, ''),
        fileName: file.name,
        sourceType: 'local',
        sourceLabel: 'ARQUIVO LOCAL',
        size: state.meta.size,
        lastModified: file.lastModified,
        duration: state.meta.duration,
        sampleRate: state.meta.sampleRate,
        channels: state.meta.channels,
        rate: state.rate,
        ...effectValues(),
        position: state.audio.currentTime || 0,
      };
      setLibraryDraft(entry, file);
      if (cfg('library.autoAdd')) await addCurrentToLibrary({ automatic: true });
    }
    return done;
  }

  async function ingest(blob, srcName, srcSize, intent = nextMediaIntent(), uiOpts = {}) {
    const file = { name: srcName, size: srcSize || blob.size };
    const hadLoaded = state.loaded;
    activeDecodeIntent = intent;
    syncStatusPriority();
    el.loading.hidden = false;
    scope.t0 = performance.now();
    dot('busy');
    if (!uiOpts.silentBusy) status(`Decodificando ${file.name}`);
    if (!hadLoaded) el.empty.hidden = true;

    let failure = 'Não foi possível decodificar o áudio';
    try {
      // Um arquivo enorme vira PCM várias vezes maior na memória e derruba a aba.
      if (blob.size > MAX_INPUT_BYTES) {
        failure = `O arquivo tem ${fmtBytes(blob.size)}, acima do limite de ${fmtBytes(MAX_INPUT_BYTES)} para abrir no navegador`;
        throw new RangeError(failure);
      }
      const bytes = await blob.arrayBuffer();
      const buf = await decodeAudio(bytes);

      /* Uma ação mais nova começou enquanto esta decodificava: descartar o
         resultado silenciosamente em vez de substituir a escolha mais recente. */
      if (intent !== mediaIntent) return null;

      const nextPeaks = await computePeaks(buf, () => intent === mediaIntent);
      if (intent !== mediaIntent) return null;
      // O vídeo da letra pode ter começado durante o download ou a decodificação.
      if (lyrics?.busy) {
        status('Esperando o vídeo ficar pronto');
        await videoDone();
        if (intent !== mediaIntent) return null;
      }
      /* A música que toca some em poucos milésimos em vez de ser cortada. O
         relógio garante a troca se a queda for interrompida por um novo Tocar. */
      if (state.playing && !document.hidden) {
        await Promise.race([
          new Promise((done) => pause({ quick: true, silent: true, then: done })),
          new Promise((done) => setTimeout(done, 160)),
        ]);
        if (intent !== mediaIntent) return null;
      }
      const nextUrl = URL.createObjectURL(blob);

      /* Trocar src interrompe a mídia anterior. Sincronizar o estado manual
         antes da troca evita botão Play/estado live presos na faixa antiga. */
      saveActiveState();
      compare(false);
      settlePlaybackRate();
      state.audio.pause();
      state.playing = false;
      syncPlayback();

      if (state.url) URL.revokeObjectURL(state.url);
      state.url = nextUrl;
      scope.lastStereo = null;
      scope.lastAnalysed = null;
      scope.ear = Core.createEar();
      scope.sound = null;
      state.audio.src = state.url;
      state.audio.load();

      state.buffer = buf;
      state.peaks = nextPeaks;
      state.meta = {
        name: file.name, size: file.size,
        sampleRate: buf.sampleRate, channels: buf.numberOfChannels,
        duration: buf.duration,
        thumbnail: String(uiOpts.thumbnail || '').trim(),
        // Nome escolhido na Biblioteca; sem ele, vale o nome do arquivo.
        title: String(uiOpts.title || '').trim() || Core.sourceTitle(file.name),
        byline: String(uiOpts.byline || '').trim(),
      };
      state.loaded = true;
      el.root.dataset.media = 'loaded';
      if (!cfg('load.keepZoom')) state.zoom = 1;
      /* “Manter zoom” preserva a escala, não a posição temporal da mídia
         anterior. Toda nova faixa começa no início da própria timeline. */
      state.view = 0;
      clampView();

      setRate(cfg('load.resetRate') ? 100 : state.rate);
      if (cfg('load.resetRate')) clearEffects();
      setRegion(null);
      syncVolume();
      syncMediaSession();
      lyrics.songChanged();

      [el.btnPlay, el.btnStop, el.btnLoop, el.btnRegion, el.scrub, el.zoomIn, el.zoomOut, el.fScrub, el.fPlay, el.lScrub, el.lPlay, ...lyricsButtons]
        .forEach((b) => { b.disabled = false; });
      el.btnExport.disabled = state.exporting;
      el.waveHost.classList.remove('is-empty');
      el.empty.hidden = true;

      // L2: troca de estado: digitação rápida, sem cursor nem desfoque
      const shownName = uiOpts.title ? state.meta.title : file.name;
      el.fileName.title = shownName;
      window.Motion.typeOut(el.fileName, shownName, {
        speed: window.Motion.T.charState,
        jitter: window.Motion.T.charStateJitter,
        charDur: 130, dy: 1, blur: 0,
        onDone: () => window.Motion.marquee(el.fileName),
      });
      el.fileMeta.textContent = `${(buf.sampleRate / 1000).toFixed(1)} kHz, ${buf.numberOfChannels === 1 ? 'mono' : 'estéreo'}, ${fmtTime(buf.duration)}`;
      el.sName.textContent = state.meta.title;
      el.sName.title = file.name;
      el.sFormat.textContent = [Core.sourceFormat(file.name), fmtBytes(file.size)].filter(Boolean).join(', ');
      el.sRate.textContent = Core.fmtSampleRate(buf.sampleRate);
      el.sCh.textContent = Core.channelLabel(buf.numberOfChannels);
      syncSourceArtwork(state.meta.thumbnail, file.name);

      resize();
      revealWave();
      renderReadouts();
      el.scopeWrap.dataset.heard = 'false';
      dot('ready');
      status(`Carregado: ${shownName}`);
      pulse(el.mascot, 'is-cheer');
      // Os ajustes guardados entram antes do som.
      uiOpts.prepare?.();
      clearTimeout(keepTimer);
      if (cfg('load.autoplay')) play();
      return true;
    } catch (err) {
      if (intent !== mediaIntent) return null;

      /* Falha é não destrutiva: se já havia uma faixa, ela continua sendo a
         sessão ativa. Sem faixa anterior, voltamos ao empty-state normal. */
      if (hadLoaded) {
        state.loaded = true;
        el.empty.hidden = true;
        el.waveHost.classList.remove('is-empty');
        dot(state.playing ? 'live' : 'ready');
        repaintScope();
      } else {
        state.loaded = false;
        el.empty.hidden = false;
        el.waveHost.classList.add('is-empty');
        dot('idle');
      }
      const memory = isMemoryError(err) && failure === 'Não foi possível decodificar o áudio';
      if (memory) uiOpts.onOutOfMemory?.();
      status(memory ? 'Memória insuficiente para abrir este áudio no navegador' : failure);
      return false;
    } finally {
      if (activeDecodeIntent === intent) {
        activeDecodeIntent = 0;
        syncStatusPriority();
        el.loading.hidden = true;
        // Cancelada no meio: a tela volta ao que mostrava antes.
        if (intent !== mediaIntent) {
          el.empty.hidden = state.loaded;
          dot(!state.loaded ? 'idle' : state.playing ? 'live' : 'ready');
          repaintScope();
        }
      }
    }
  }

  /* ══ export WAV (offline render, sem pitch shift) ═════
     wavGen é um gerador: cede o controle a cada bloco de amostras.
     A mesma função serve ao Worker (drenada em laço fechado) e ao
     fallback na thread principal (drenada com yields reais), sem
     duplicar o codificador em dois lugares.                        */
  function* wavGen(chans, sampleRate, depth, opts) {
    const ch = chans.length, len = chans[0].length;
    const float = depth === '32f';
    const bytes = float ? 4 : depth === '24' ? 3 : 2;
    const YIELD = 0xFFFFF;   // ~1 M amostras entre pausas

    let gain = 1;
    if (opts && (opts.normalize || (opts.protect && !float))) {
      let peak = 0;
      for (let c = 0; c < ch; c++) {
        const a = chans[c];
        for (let i = 0; i < len; i++) {
          const v = a[i] < 0 ? -a[i] : a[i];
          if (v > peak) peak = v;
          if ((i & YIELD) === 0) yield;
        }
      }
      const ceiling = opts.normalize ? Math.pow(10, (opts.ceiling || 0) / 20) : 1;
      // Sem normalizar, só baixa o que passaria do máximo; nunca aumenta.
      gain = peak > (opts.normalize ? 1e-6 : 1) ? ceiling / peak : 1;
    }

    const blockAlign = ch * bytes;
    const dataLen = len * blockAlign;
    const pad = dataLen & 1; // blocos RIFF têm tamanho par
    const out = new ArrayBuffer(44 + dataLen + pad);
    const v = new DataView(out);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + dataLen + pad, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, float ? 3 : 1, true);
    v.setUint16(22, ch, true); v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * blockAlign, true);
    v.setUint16(32, blockAlign, true); v.setUint16(34, bytes * 8, true);
    str(36, 'data'); v.setUint32(40, dataLen, true);

    let o = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < ch; c++) {
        const s = chans[c][i] * gain;
        if (float) {
          v.setFloat32(o, s, true); // float guarda picos acima de 0 dBFS
        } else if (bytes === 3) {
          const n = Math.max(-0x800000, Math.min(0x7FFFFF, Math.round(s * 0x800000)));
          v.setUint8(o, n & 0xFF);
          v.setUint8(o + 1, (n >> 8) & 0xFF);
          v.setUint8(o + 2, (n >> 16) & 0xFF);
        } else {
          v.setInt16(o, Math.max(-0x8000, Math.min(0x7FFF, Math.round(s * 0x8000))), true);
        }
        o += bytes;
      }
      if ((i & YIELD) === 0) yield;
    }
    return out;
  }

  /* O Worker roda o texto destas duas funções, uma tarefa por vez. */
  const EXPORT_WORKER_SRC = `
    ${wavGen.toString()}
    ${Core.resampleGen.toString()}
    self.onmessage = (e) => {
      const { task, args } = e.data;
      const g = (task === 'wav' ? wavGen : resampleGen)(...args);
      let r = g.next();
      while (!r.done) r = g.next();
      self.postMessage(r.value, [r.value.buffer || r.value]);
    };
  `;
  let exportWorkerURL = null;
  const workerURL = () => {
    if (!exportWorkerURL) {
      exportWorkerURL = URL.createObjectURL(new Blob([EXPORT_WORKER_SRC], { type: 'text/javascript' }));
    }
    return exportWorkerURL;
  };

  const inWorker = (task, args, transfer) => new Promise((resolve, reject) => {
    const w = new Worker(workerURL());
    const end = (settle) => (e) => { w.terminate(); settle(e); };
    w.onmessage = end((e) => resolve(e.data));
    w.onerror = end(reject);
    w.postMessage({ task, args }, transfer);
  });

  /* Tenta no Worker. Se ele não existir ou falhar, repete na thread principal,
     cedendo a vez entre blocos. makeArgs é chamado de novo porque o Worker fica
     com a cópia enviada. */
  async function runTask(task, makeArgs) {
    try {
      const { args, transfer } = makeArgs();
      return await inWorker(task, args, transfer);
    } catch (e) {
      // Sem memória no worker, repetir aqui dobraria o uso e travaria a aba.
      if (isMemoryError(e)) throw e;
    }
    const g = (task === 'wav' ? wavGen : Core.resampleGen)(...makeArgs().args);
    let r = g.next();
    while (!r.done) {
      await new Promise((res) => setTimeout(res, 0));
      r = g.next();
    }
    return r.value;
  }

  async function encodeWav(chans, sampleRate, depth, opts) {
    const wav = await runTask('wav', () => {
      const copy = chans.map((a) => a.slice());
      return { args: [copy, sampleRate, depth, opts], transfer: copy.map((a) => a.buffer) };
    });
    return new Blob([wav], { type: 'audio/wav' });
  }

  // Juntar os canais de um 5.1 soma volume, então o ganho é medido depois.
  function encodeM4a(chans, sampleRate, opts) {
    const pair = chans.length > 2 ? window.VideoModel.stereo(chans) : chans;
    return window.LyricsVideo.encodeSound(pair, sampleRate, Core.exportGain(pair, opts));
  }

  /* Áudio de saída, um Float32Array por canal. Duração e tom mudam juntos na
     troca de taxa; os efeitos entram depois, já na velocidade final. */
  async function renderOutput(src, plan, sr, values) {
    const margin = Math.ceil(64 * Math.max(1, plan.step));
    const lo = Math.max(0, plan.from - margin);
    const hi = Math.min(src.length, Math.ceil(plan.from + plan.body * plan.step) + margin);
    const chans = await Promise.all(Array.from({ length: src.numberOfChannels }, (_, c) => {
      const data = src.getChannelData(c);
      if (plan.step === 1) {
        const out = new Float32Array(plan.body);
        out.set(data.subarray(plan.from, plan.from + plan.body));
        return out;
      }
      return runTask('resample', () => {
        const input = data.slice(lo, hi);
        return { args: [input, plan.from - lo, plan.step, plan.body], transfer: [input.buffer] };
      });
    }));
    if (!Core.EFFECTS.some((name) => values[name] > 0)) return chans;

    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const oac = new OAC(plan.channels, plan.frames, sr);
    const node = oac.createBufferSource();
    node.buffer = oac.createBuffer(chans.length, plan.body, sr);
    chans.forEach((data, c) => node.buffer.copyToChannel(data, c));
    const nodes = effectNodes(oac);
    tuneEffects(nodes, values, { smooth: false });
    node.connect(nodes.input);
    nodes.output.connect(oac.destination);
    node.start();
    const out = await oac.startRendering();
    return Array.from({ length: out.numberOfChannels }, (_, c) => out.getChannelData(c));
  }

  /* ── nome do arquivo por template ───────────────────── */
  const outSampleRate = () => Core.outSampleRate(cfg('export.sampleRate'), state.meta.sampleRate, outFormat());
  // O navegador que não codifica AAC (ou o acesso por http na rede) só exporta WAV.
  const outFormat = () => (state.canM4a && cfg('export.format') === 'm4a' ? 'm4a' : 'wav');

  /* Limites de memória do navegador. Um ArrayBuffer passa de ~2 GB com
     dificuldade, e o tamanho no cabeçalho do WAV é de 32 bits. Ficam depois de
     outSampleRate porque tests/ui-export.test.js executa a seção de exportação
     a partir dessa linha. */
  const MAX_WAV_BYTES = 2 * 1024 * 1024 * 1024 - 64 * 1024 * 1024;
  const MAX_INPUT_BYTES = 1024 * 1024 * 1024;
  const isMemoryError = (e) => e instanceof RangeError
    || /RangeError|allocation failed|out of memory|memória/i.test(String((e && (e.message || e.type)) || e));

  /* Tokens, saneamento, teto de 176 code points e nomes de
     dispositivo reservados do Windows vivem em core.js e têm
     cobertura em tests/core.test.js. */
  const outName = (sr) => Core.outName(cfg('export.name'), {
    name: `${state.meta.title}${state.region ? ' trecho' : ''}.wav`,
    format: outFormat(),
    rate: state.rate,
    sampleRate: sr,
  });
  const exportText = () => (state.region ? 'Exportar trecho' : `Exportar ${outFormat().toUpperCase()}`);
  const exportPlan = (sr) => Core.exportPlan({
    duration: state.meta.duration, sourceRate: state.meta.sampleRate, channels: state.meta.channels,
    rate: state.rate, sampleRate: sr, reverb: state.reverb, bass: state.bass, spin: state.spin, region: state.region,
  });
  function renderExportSummary() {
    // A operação mantém o resumo que foi confirmado, mesmo com ajustes posteriores.
    if (state.exporting) return;
    if (!state.loaded) {
      el.exportName.textContent = '—';
      el.exportName.removeAttribute('title');
      el.exportFormat.textContent = '—';
      el.exportProcessing.textContent = '';
      el.exportProcessing.hidden = true;
      return;
    }
    const sr = outSampleRate();
    const depth = cfg('export.bits');
    const name = outName(sr);
    const m4a = outFormat() === 'm4a';
    const channels = Math.min(exportPlan(sr).channels, m4a ? 2 : Infinity);
    if (!el.btnExport.classList.contains('is-done')) el.exportLabel.textContent = exportText();
    el.exportName.textContent = name;
    el.exportName.title = name;
    const quality = m4a ? 'M4A, AAC a 192 kbps' : `WAV, ${depth === '32f' ? '32 bits float' : `${depth} bits PCM`}`;
    el.exportFormat.textContent = `${quality}, ${sr / 1000} kHz, ${channels} ${channels === 1 ? 'canal' : 'canais'}`;
    el.exportProcessing.textContent = [
      state.region && `Trecho de ${outTimeText(state.region.start)} a ${outTimeText(state.region.end)}, com ${outTimeText(state.region.end - state.region.start)}`,
      state.reverb > 0 && `Reverb a ${state.reverb}%`,
      state.bass > 0 && `Graves a ${state.bass}%`,
      state.spin > 0 && `8D a ${state.spin}%`,
      cfg('export.normalize') && `Pico normalizado a ${Number(cfg('export.ceiling')).toFixed(1)} dBFS`,
    ].filter(Boolean).join('. ');
    el.exportProcessing.hidden = !el.exportProcessing.textContent;
  }

  el.btnExport.addEventListener('click', async () => {
    if (!state.buffer || state.exporting) return;
    renderExportSummary();
    state.exporting = true;
    syncStatusPriority();
    el.btnExport.disabled = true;
    el.btnExport.setAttribute('aria-busy', 'true');
    if (motionSweep()) {
      el.btnExport.classList.add('is-busy');
      el.exportLabel.classList.add('is-working');
    }
    window.Motion.cancel(el.exportLabel);
    el.exportLabel.textContent = 'Renderizando…';
    scope.t0 = performance.now();
    if (!state.playing) dot('busy'); // tocando, o desenho segue a música
    status('Renderizando saída offline');
    let done = null;
    try {
      const src = state.buffer;
      const sr = outSampleRate();
      // Capturar a saída antes do primeiro await mantém arquivo e resumo coerentes.
      const name = outName(sr);
      const m4a = outFormat() === 'm4a';
      const depth = cfg('export.bits');
      const values = effectValues();
      const plan = exportPlan(sr);
      // Efeitos e a troca de velocidade podem passar do máximo; protect só abaixa, se precisar.
      const opts = { normalize: cfg('export.normalize'), ceiling: cfg('export.ceiling'), protect: hasEffects() || plan.step !== 1 };
      /* O WAV inteiro é montado num ArrayBuffer só, e o cabeçalho RIFF guarda o
         tamanho em 32 bits. Acima do limite, avisar antes de renderizar em vez
         de travar a aba e falhar com uma mensagem genérica. */
      const wavBytes = 44 + plan.frames * plan.channels * (depth === '32f' ? 4 : depth === '24' ? 3 : 2);
      if (!m4a && wavBytes > MAX_WAV_BYTES) {
        status(`A saída teria ${fmtBytes(wavBytes)}, acima do limite de ${fmtBytes(MAX_WAV_BYTES)} do navegador. Exporte em M4A, use 16 bits ou marque um trecho`);
        return;
      }
      const out = await renderOutput(src, plan, sr, values);
      el.exportLabel.textContent = 'Codificando…';
      status(m4a ? 'Codificando M4A' : 'Codificando WAV');
      const blob = m4a ? await encodeM4a(out, sr, opts) : await encodeWav(out, sr, depth, opts);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      done = { name: a.download, size: blob.size };
    } catch (err) {
      status(isMemoryError(err) ? 'Memória insuficiente para exportar. Marque um trecho menor e tente de novo' : 'Falha ao renderizar a saída');
    } finally {
      state.exporting = false;
      syncStatusPriority();
      el.btnExport.disabled = !state.loaded;
      el.btnExport.classList.remove('is-busy');
      el.btnExport.removeAttribute('aria-busy');
      el.exportLabel.classList.remove('is-working');
      el.exportLabel.textContent = exportText();
      renderExportSummary();
      dot(state.playing ? 'live' : 'ready');
      repaintScope();
    }
    if (done) {
      announceExport(done.name, done.size);
      celebrateExport();
    }
  });

  /* aviso ao sair com exportação, vídeo ou gravação na Biblioteca em curso */
  window.addEventListener('beforeunload', (e) => {
    if ((state.exporting || lyrics.busy || libraryAddBusy) && cfg('load.confirmExit')) { e.preventDefault(); e.returnValue = ''; }
  });

  // Formato do arquivo, ao lado do título. Só aparece se o navegador sabe codificar M4A.
  const syncExportKind = () => {
    el.exportKind.hidden = !state.canM4a;
    for (const button of el.exportKind.children) {
      const on = button.dataset.format === outFormat();
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-pressed', String(on));
    }
  };
  el.exportKind.addEventListener('click', (e) => {
    const format = e.target.closest('button')?.dataset.format;
    if (format && !state.exporting) window.Settings.set('export.format', format);
  });
  window.LyricsVideo.canEncodeSound().then((can) => { state.canM4a = can; syncExportKind(); renderExportSummary(); });

  /* Confirmação no próprio botão: check e "Exportado" por alguns segundos, e o
     gato espia mais alto. */
  let exportDoneTimer = 0;
  function celebrateExport() {
    clearTimeout(exportDoneTimer);
    el.exportIcon.setAttribute('href', '#ui-icon-check');
    el.exportLabel.textContent = 'Exportado';
    el.btnExport.classList.add('is-done');
    pulse(el.mascot, 'is-cheer');
    exportDoneTimer = setTimeout(() => {
      el.exportIcon.setAttribute('href', '#ui-icon-download');
      el.btnExport.classList.remove('is-done');
      if (!state.exporting) el.exportLabel.textContent = exportText();
    }, 2600);
  }

  /* Exportação é a referência visual do status padrão. A única diferença
     é a sustentação maior para dar tempo de ler nome e tamanho do arquivo. */
  function announceExport(name, size) {
    const text = `${name} (${fmtBytes(size)})`;
    const hold = Math.round(cfg('motion.exportHold') * 1000);
    if (!cfg('motion.status')) { plainTemp(text, 'Exportado: ', hold); return; }
    clearTimeout(tempTimer);
    window.Motion.status(el.statusMsg, text, {
      lead: 'Exportado: ',
      hold,
      caret: cfg('motion.caret'),
    });
  }

  /* ═══ Focus Mode ═════════════════════════════════════════
     A mesma apresentação do osciloscópio em escala de tela.
     A interface normal se recolhe; no rodapé permanecem só a
     reprodução, posição e velocidade, discretas mas operáveis. */
  let focusTimer = 0;
  let focusIdleTimer = 0;
  const FOCUS_IDLE_MS = 2500;
  const focusBackground = new Map();
  const OPEN_SELECTOR = !!window.CSS && CSS.supports('selector(select:open)');
  let listByPointer = false;
  const listOpen = () => OPEN_SELECTOR && el.fVisualizer.matches(':open');
  let listPressedAt = 0;
  el.fVisualizer.addEventListener('pointerdown', () => { listByPointer = true; listPressedAt = performance.now(); });
  el.fVisualizer.addEventListener('keydown', (e) => {
    listByPointer = false;
    // Fechada, a lista leria a letra como busca: F escolheria Ferrofluido.
    if (listOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'v' && key !== 'f') return;
    e.preventDefault();
    if (e.repeat) return;
    if (key === 'v') stepVisualizer(e.shiftKey ? -1 : 1);
    else toggleFocus();
  });
  // Aberta com o mouse e fechada sem escolher: solta o foco, e Espaço volta a pausar.
  el.focus.addEventListener('pointermove', () => {
    if (!listByPointer || !OPEN_SELECTOR || listOpen() || performance.now() - listPressedAt < 300) return;
    listByPointer = false;
    el.fVisualizer.blur();
  }, { passive: true });

  /* Tocando, a barra some depois de alguns segundos sem mexer o mouse.
     Pausado, ou com o foco do teclado na barra, ela fica visível. */
  function focusWake() {
    clearTimeout(focusIdleTimer);
    delete el.focus.dataset.idle;
    if (!state.focus || !state.playing) return;
    focusIdleTimer = setTimeout(() => {
      // Com a lista de visualizações aberta o mouse não chega à página: a barra espera.
      if (listOpen()) { focusWake(); return; }
      if (listByPointer) el.fVisualizer.blur();
      const keyboardInBar = el.focus.querySelector(':focus-visible') !== null;
      if (state.focus && state.playing && !keyboardInBar && !state.fScrubbing) el.focus.dataset.idle = '1';
    }, FOCUS_IDLE_MS);
  }
  ['pointermove', 'pointerdown', 'keydown', 'wheel'].forEach((type) => {
    el.focus.addEventListener(type, focusWake, { passive: true });
  });

  function syncFocus(cur, r) {
    el.fCur.textContent = fmtTime(cur / r);
    syncScrubPosition(el.fScrub, cur, state.meta.duration, state.fScrubbing);
  }

  /* Voo do modo foco. A visualização do cabeçalho (el.scope) cresce até a
     tela cheia numa mola de cauda longa (Motion.spring) e, ao sair, volta
     para o lugar dela. O canvas do modo foco é medido já no lugar final e
     desenhado por transform como se estivesse no cabeçalho (FLIP), então
     voa sem mudar o layout. Na mesma mola o fundo escurece por baixo e,
     no começo e no fim do voo, as duas visualizações se cruzam (uma some
     enquanto a outra aparece), sem troca seca. Clicar de novo no meio do
     voo inverte o caminho a partir de onde está. */
  let focusSpring = null;
  let focusFlying = false;
  let focusGeom = null;
  const FOCUS_CROSS = 0.22; // trecho do voo em que as duas visualizações se cruzam

  function focusMeasure() {
    const from = el.scope.getBoundingClientRect();
    el.scopeFocus.style.transform = '';
    const to = el.scopeFocus.getBoundingClientRect();
    if (!from.width || !from.height || !to.width || !to.height) return null;
    return {
      dx: from.left - to.left,
      dy: from.top - to.top,
      sx: from.width / to.width,
      sy: from.height / to.height,
    };
  }

  function focusPaint(p) {
    const q = clamp(p, 0, 1);
    el.focus.style.setProperty('--focus-bg', q.toFixed(4));
    const g = focusGeom;
    if (g) {
      const k = 1 - p;
      el.scopeFocus.style.transform =
        `translate(${(g.dx * k).toFixed(2)}px, ${(g.dy * k).toFixed(2)}px) ` +
        `scale(${(g.sx + (1 - g.sx) * p).toFixed(5)}, ${(g.sy + (1 - g.sy) * p).toFixed(5)})`;
    }
    const cross = Math.min(1, q / FOCUS_CROSS);
    el.scopeFocus.style.opacity = cross.toFixed(3);
    el.scopeWrap.style.opacity = (1 - cross).toFixed(3);
  }

  function focusClearFlight() {
    focusFlying = false;
    focusGeom = null;
    el.focus.classList.remove('is-entering');
    el.scopeFocus.style.transform = '';
    el.scopeFocus.style.opacity = '';
    el.focus.style.removeProperty('--focus-bg');
    el.scopeWrap.style.opacity = '';
  }

  // Chegou à tela cheia: só agora a interface por trás some.
  function focusLanded() {
    focusClearFlight();
    if (!state.focus) return;
    el.root.dataset.focus = '1';
    if (views.focus.resize()) repaintScope();
  }

  function focusGone() {
    focusClearFlight();
    if (state.focus) return;
    el.focus.hidden = true;
  }

  function focusFly(target, onDone) {
    focusGeom = focusMeasure();
    focusFlying = true;
    const kick = target === 1 ? 2.4 : -2.8; // o clique responde na hora
    if (focusSpring) {
      focusPaint(focusSpring.value);
      focusSpring.to(target, { velocity: kick, onDone });
    } else {
      focusSpring = window.Motion.spring({
        from: 1 - target, to: target, stiffness: 110, velocity: kick,
        onUpdate: focusPaint, onDone,
      });
    }
  }

  let focusByKeyboard = false;
  function focusOn() {
    if (state.focus) return;
    if (window.Settings.isOpen()) window.Settings.close({ restoreFocus: false });
    importMenuOpen(false);
    state.focus = true;
    clearTimeout(focusTimer);
    const wasHidden = el.focus.hidden;
    el.focus.hidden = false;
    el.focus.inert = false;
    el.scopeWrap.setAttribute('aria-expanded', 'true');
    for (const sibling of el.focus.parentElement.children) {
      if (sibling === el.focus) continue;
      focusBackground.set(sibling, sibling.inert);
      sibling.inert = true;
    }
    el.fScrub.disabled = !state.loaded;
    el.fPlay.disabled = !state.loaded;
    syncPlayback();
    renderReadouts();
    syncFocus(state.audio.currentTime || 0, state.rate / 100);

    if (window.Motion.reduced()) {
      focusSpring?.stop();
      focusSpring = null;
      el.focus.classList.add('is-on');
      focusLanded();
    } else {
      if (wasHidden) void el.focus.offsetWidth; // estado inicial antes das transições
      el.focus.classList.add('is-entering', 'is-on');
      el.scopeFocus.style.transform = '';
      views.focus.resize();
      repaintScope();
      focusFly(1, focusLanded);
    }
    (state.loaded ? el.fPlay : el.fExit).focus({ preventScroll: true });
    focusWake();
    flash('Modo foco');
  }

  function focusOff() {
    if (!state.focus) return;
    state.focus = false;
    el.focus.inert = true;
    el.focus.classList.remove('is-on', 'is-entering');
    el.scopeWrap.setAttribute('aria-expanded', 'false');
    delete el.root.dataset.focus; // a interface volta por baixo do fundo que clareia
    for (const [sibling, inert] of focusBackground) sibling.inert = inert;
    focusBackground.clear();
    clearTimeout(focusTimer);
    clearTimeout(focusIdleTimer);
    delete el.focus.dataset.idle;
    // Quem entrou pelo teclado volta para a visualização do cabeçalho. Quem
    // clicou não: com o foco ali, o Espaço reabriria o modo em vez de pausar.
    if (focusByKeyboard) el.scopeWrap.focus({ preventScroll: true, focusVisible: false });
    else document.activeElement?.blur?.();
    resize();
    if (window.Motion.reduced()) {
      focusSpring?.stop();
      focusSpring = null;
      focusGone();
      return;
    }
    focusFly(0, focusGone);
  }

  /* ═══ Letra ══════════════════════════════════════════════
     A tela fica em lyrics.js; daqui ela recebe a música e o tempo. Abrir a letra
     pelo modo foco troca uma tela pela outra. */
  lyrics = window.LyricsView.create({
    song: () => (state.loaded ? state.meta : null),
    time: () => state.audio.currentTime || 0,
    duration: () => state.audio.duration || 0,
    rate: () => state.rate / 100,
    playing: () => state.playing,
    seek: (t) => seek(t),
    views: window.Settings.GROUPS.flatMap((group) => group.fields || []).find((field) => field.k === 'lyrics.view').opts,
    view: () => cfg('lyrics.view'),
    setView: (view) => window.Settings.set('lyrics.view', view),
    size: () => cfg('lyrics.size') / 100,
    setSize: (size) => window.Settings.set('lyrics.size', Math.round(size * 100)),
    turn: () => (cfg('lyrics.motion') === 'whole' ? null : { force: cfg('lyrics.force'), own: { own: 1, words: 0.6 }[cfg('lyrics.motion')] || 0, words: cfg('lyrics.motion') === 'words' }),
    // O vídeo usa o trecho A-B: ele já repete tocando e já sabe ser exportado.
    region: () => state.region,
    regionStart: () => state.regionStart,
    setRegion: (region, start) => setRegion(region, start),
    play: () => { if (!state.playing) toggle(); },
    pause: () => { if (state.playing) toggle(); },
    peaks: () => state.peaks,
    buffer: () => (state.loaded ? state.buffer : null),
    timeText: (t) => outTimeText(t),
    readTime: (text) => {
      const t = Core.parseTime(text, { format: cfg('tl.format'), sampleRate: state.meta.sampleRate });
      return t == null ? null : t * rulerRate();
    },
    fileName: (title) => `${Core.sanitizeStem(title, state.meta.title)}.mp4`,
    sound: clipSound,
    onOpen: () => {
      if (window.Settings.isOpen()) window.Settings.close({ restoreFocus: false });
      importMenuOpen(false);
      if (state.focus) focusOff();
    },
  });
  /* O som do trecho com a velocidade e os efeitos de agora, sem a cauda do reverb:
     o vídeo acaba junto com o trecho. */
  function clipSound(region, sampleRate) {
    const plan = Core.exportPlan({
      duration: state.buffer.duration, sourceRate: state.buffer.sampleRate, channels: state.buffer.numberOfChannels,
      rate: state.rate, sampleRate, reverb: state.reverb, bass: state.bass, spin: state.spin, region,
    });
    return renderOutput(state.buffer, plan, sampleRate, effectValues())
      .then((chans) => chans.map((data) => data.subarray(0, plan.body)));
  }
  function toggleLyrics() {
    if (lyrics.isOpen) lyrics.close();
    else if (state.loaded) lyrics.open();
    else flash('Abra uma música para ver a letra');
  }
  lyricsButtons.forEach((button) => button.addEventListener('click', toggleLyrics));
  function dropLyrics(file) {
    if (!state.loaded) { flash('Abra a música antes de soltar a letra'); return; }
    lyrics.open();
    lyrics.openFile(file);
  }

  function toggleFocus() {
    if (lyrics.isOpen) lyrics.close({ restoreFocus: false });
    if (state.focus) { focusOff(); return; }
    if (!cfg('scope.on')) { flash('A visualização está desligada nas Configurações'); return; }
    focusByKeyboard = false;
    focusOn();
  }
  el.scopeWrap.addEventListener('click', (e) => {
    if (state.focus) { focusOff(); return; }
    focusByKeyboard = e.detail === 0;
    focusOn();
  });
  el.fExit.addEventListener('click', focusOff);
  el.focus.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !state.focus) return;
    const controls = Array.from(el.focus.querySelectorAll('button:not(:disabled), input:not(:disabled), select'));
    const first = controls[0], last = controls[controls.length - 1];
    if (!controls.includes(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  });
  let focusResizeRaf = 0;
  new ResizeObserver(() => {
    if (!state.focus || focusResizeRaf || focusFlying) return;
    focusResizeRaf = requestAnimationFrame(() => {
      focusResizeRaf = 0;
      if (!state.focus) return;
      if (views.focus.resize()) repaintScope();
    });
  }).observe(el.scopeFocus);

  /* ── troca de visualizador ─────────────────────────────── */
  const VISUALIZERS = [
    ['vectorscope', 'Vectorscope'], ['waveform', 'Osciloscópio'], ['sand', 'Areia'], ['disc', 'Disco em relevo'],
    ['ridge', 'Cordilheira'], ['fluid', 'Ferrofluido'], ['lake', 'Lago'], ['flock', 'Revoada'],
  ];
  function visualizerName() {
    return VISUALIZERS.find(([id]) => id === cfg('scope.visualizer'))[1];
  }
  function setVisualizer(id) {
    window.Settings.set('scope.visualizer', id);
    flash(`Visualização: ${visualizerName()}`);
  }
  function stepVisualizer(by) {
    if (!cfg('scope.on')) { flash('A visualização está desligada nas Configurações'); return; }
    const at = VISUALIZERS.findIndex(([id]) => id === cfg('scope.visualizer'));
    setVisualizer(VISUALIZERS[(at + by + VISUALIZERS.length) % VISUALIZERS.length][0]);
  }
  el.fVisualizer.replaceChildren(...VISUALIZERS.map(([id, name]) => new Option(name, id)));
  el.fVisualizer.addEventListener('change', () => {
    setVisualizer(el.fVisualizer.value);
    // Escolhida com o mouse, a lista solta o foco: Espaço volta a pausar e a barra some sozinha.
    if (listByPointer) el.fVisualizer.blur();
  });

  /* ═══ janela independente ════════════════════════════════
     Espelho visual da mesma sessão: sem timeline, sem
     controles e sem segunda fonte de áudio. A janela pede um
     quadro por ciclo de vídeo e recebe o quadro corrente.   */
  const popState = (on) => {
    const name = visualizerName();
    const label = on ? `Fechar a janela: ${name}` : `${name} em janela separada`;
    el.btnPop.setAttribute('aria-pressed', String(on));
    el.btnPop.title = label;
    el.btnPop.setAttribute('aria-label', label);
  };

  function popToggle() {
    if (pop.win && !pop.win.closed) {
      try { pop.win.close(); } catch (e) { /* já fechada */ }
      pop.win = null; popState(false);
      flash('Janela fechada');
      return;
    }
    let w = null;
    try { w = window.open('scope.html', 'tempo-scope', 'width=760,height=280'); } catch (e) { w = null; }
    if (!w) {
      status('O navegador bloqueou a janela do visualizador. Permita janelas para este endereço');
      return;
    }
    pop.win = w;
    popState(true);
    flash(`${visualizerName()} em janela separada`);
  }
  el.btnPop.addEventListener('click', popToggle);

  window.addEventListener('message', (e) => {
    // Só a janela separada do próprio app (mesma origem) recebe áudio e título.
    if (POP_ORIGIN === '*' ? !pop.win || e.source !== pop.win : e.origin !== POP_ORIGIN) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'tempo:hello') { pop.win = e.source || pop.win; popState(true); }
    else if (d.type === 'tempo:need') { if (e.source) pop.win = e.source; sendPopFrame(performance.now()); }
    else if (d.type === 'tempo:closed') { pop.win = null; popState(false); }
  });
  setInterval(() => {
    if (pop.win && pop.win.closed) { pop.win = null; popState(false); }
  }, 1500);
  // No celular, a página em segundo plano pode ser descartada sem beforeunload.
  window.addEventListener('pagehide', saveActiveState);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveActiveState(); });
  window.addEventListener('beforeunload', () => {
    if (pop.win && !pop.win.closed) {
      try { pop.win.postMessage({ type: 'tempo:bye' }, POP_ORIGIN); } catch (e) { /* noop */ }
    }
  });

  /* ═══ importação por link / yt-dlp ═════════════════════
     Fluxo em duas etapas:
       1. URL -> backend -> metadados (sem download)
       2. confirmação -> backend -> áudio -> decodeAudioData
     O yt-dlp nunca entra no motor de áudio. A partir do Blob,
     o caminho é exatamente o mesmo de um arquivo local.       */
  const linkUI = {
    busy: false,
    ctrl: null,
    meta: null,
    importedUrl: null,
    pctShown: -1,
    pctAt: 0,
    pasteTimer: 0,
    pastePending: false,
    op: 0,
    phase: 'idle',
    authSyncToken: 0,
    authErrorCode: '',
  };

  async function syncRemoteAuth({ notify = false } = {}) {
    const token = ++linkUI.authSyncToken;
    const browser = cfg('remote.authBrowser');
    try {
      const result = await window.RemoteImport.configureAuth(browser);
      if (token !== linkUI.authSyncToken) return false;
      if (notify) {
        const names = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', brave: 'Brave', vivaldi: 'Vivaldi' };
        const message = result.mode === 'auto'
          ? (result.auto?.active
            ? `Sessão validada do ${result.auto.active.browser_label}`
            : 'Detecção automática ativada. A sessão será validada no próximo link restrito')
          : (result.mode === 'browser'
            ? `Cookies do ${names[browser] || browser} em uso só para conteúdo restrito`
            : (result.dedicated?.connected
              ? 'Cookies de navegador desligados. A Conta do YouTube continua valendo'
              : 'Cookies de navegador desligados'));
        window.Settings.feedback?.(message, { hold: 4200 });
      }
      return true;
    } catch (error) {
      if (token !== linkUI.authSyncToken) return false;
      window.Settings.feedback?.(netFail(error), { kind: 'err', hold: 5200 });
      return false;
    }
  }

  function syncStatusPriority() {
    const on = state.exporting || activeDecodeIntent !== 0 || linkUI.busy;
    if (on) el.root.dataset.statusPriority = '1';
    else delete el.root.dataset.statusPriority;
    // Durante a importação por link o progresso fica na própria barra de link.
    statusDots.set(state.exporting ? 'grid' : (activeDecodeIntent !== 0 && !linkUI.busy ? 'tumble' : null));
  }

  function linkSyncImportButton() {
    const currentUrl = linkUI.meta && linkUI.meta.requestUrl ? linkUI.meta.requestUrl : '';
    const imported = Boolean(currentUrl && linkUI.importedUrl === currentUrl);
    el.urlImport.disabled = linkUI.busy || imported || !currentUrl;
    el.urlImport.textContent = imported ? 'Importado' : 'Importar áudio';
    el.urlImport.setAttribute('aria-busy', String(linkUI.busy && linkUI.phase === 'import'));
    if (imported) {
      el.urlImport.title = 'Este áudio já foi importado.';
      el.urlImport.setAttribute('aria-label', 'Áudio já importado');
    } else {
      el.urlImport.removeAttribute('title');
      el.urlImport.removeAttribute('aria-label');
    }
  }

  function linkSetBusy(on, phase = 'idle') {
    linkUI.busy = Boolean(on);
    linkUI.phase = on ? phase : 'idle';
    if (on) el.linkbar.dataset.phase = phase;
    else el.linkbar.removeAttribute('data-phase');
    el.linkbar.setAttribute('aria-busy', String(linkUI.busy));
    if (!linkUI.busy) urlDots.set(null);
    el.url.disabled = linkUI.busy;
    el.urlGo.disabled = linkUI.busy;
    el.urlGo.setAttribute('aria-busy', String(linkUI.busy && phase === 'analyze'));
    el.urlCancel.hidden = !linkUI.busy;
    el.urlCancel.textContent = phase === 'analyze' ? 'Cancelar análise' : (phase === 'auth' ? 'Cancelar' : 'Cancelar importação');
    el.urlClose.setAttribute('aria-label', linkUI.busy ? 'Cancelar e fechar importação por link' : 'Fechar importação por link');
    el.urlClose.title = linkUI.busy ? 'Cancelar e fechar' : 'Fechar';
    if (el.urlAuth) el.urlAuth.disabled = linkUI.busy;
    linkSyncImportButton();
    if (!on && document.activeElement === el.urlCancel) {
      (!el.urlPreview.hidden && !el.urlImport.disabled ? el.urlImport : el.url).focus({ preventScroll: true });
    }
    syncStatusPriority();
  }

  function linkBegin(phase) {
    const op = ++linkUI.op;
    const ctrl = new AbortController();
    linkUI.ctrl = ctrl;
    linkSetBusy(true, phase);
    clearTimeout(tempTimer);
    window.Motion.cancel(el.statusMsg);
    el.statusMsg.textContent = '';
    return { op, ctrl };
  }

  const linkIsCurrent = (op) => op === linkUI.op;

  let linkParked = false;
  function linkOpen(on) {
    const restoreFocus = !on && el.linkbar.contains(document.activeElement);
    el.linkbar.hidden = !on;
    if (on) importMenuOpen(false);
    if (on) {
      el.url.focus();
      el.url.select();
    } else {
      linkMsg('');
      linkAbort();
      if (restoreFocus) el.btnImport.focus({ preventScroll: true, focusVisible: false });
    }
  }

  function linkMsg(text, kind) {
    el.urlMsg.hidden = !text;
    window.Motion.cancel(el.urlMsg);
    if (!text) {
      el.urlMsg.textContent = '';
      el.url.removeAttribute('aria-invalid');
    } else if (kind !== 'err' && cfg('motion.status')) {
      window.Motion.status(el.urlMsg, text, { persist: true, caret: false, intensity: 0.9 });
    } else {
      el.urlMsg.textContent = text;
    }
    if (kind) el.urlMsg.dataset.kind = kind; else el.urlMsg.removeAttribute('data-kind');
  }

  const AUTH_ACTION_CODES = new Set([
    'authentication_required',
    'youtube_playback_verification_required',
    'youtube_po_token_unavailable',
    'youtube_po_token_failed',
    'browser_locked',
    'browser_not_found',
    'youtube_session_not_found',
    'youtube_session_expired',
  ]);
  const PO_TOKEN_CODES = new Set([
    'youtube_playback_verification_required',
    'youtube_po_token_unavailable',
    'youtube_po_token_failed',
  ]);

  function linkAuthAction(error = null) {
    if (!el.urlAuthWrap || !el.urlAuth) return;
    const visible = Boolean(error && AUTH_ACTION_CODES.has(error.code));
    linkUI.authErrorCode = visible ? error.code : '';
    el.urlAuthWrap.hidden = !visible;
    if (!visible) return;
    const poTokenError = PO_TOKEN_CODES.has(error.code);
    const expired = error.code === 'youtube_session_expired';
    el.urlAuth.textContent = poTokenError ? 'Tentar novamente' : (expired ? 'Entrar de novo' : 'Entrar no YouTube');
    if (el.urlAuthHint) {
      el.urlAuthHint.textContent = poTokenError
        ? 'O VARISPEED tenta de novo com a verificação de reprodução; uma janela auxiliar minimizada pode aparecer por alguns segundos.'
        : error.code === 'browser_locked'
        ? 'O navegador escolhido está aberto. Feche-o ou entre pela janela do VARISPEED; depois este link é tentado de novo sozinho.'
        : (expired
          ? 'Entre de novo na janela que vai abrir. Depois o VARISPEED tenta este link sozinho.'
          : 'Abre uma janela para você entrar. Depois o VARISPEED tenta este link de novo sozinho.');
    }
  }

  /* shape: 'tumble' para trazer dados (baixar, decodificar); 'double' para
     esperar uma resposta de fora (analisar o link, aguardar o login). */
  function linkStage(label, mode, shape = 'tumble') {
    el.urlProg.hidden = false;
    el.urlProg.removeAttribute('data-out');
    el.urlTrack.dataset.mode = mode || 'indet';
    urlDots.set(mode === 'det' ? null : shape);
    el.urlTrack.setAttribute('aria-valuetext', label);
    if (mode === 'det') el.urlTrack.setAttribute('aria-valuenow', '0');
    else el.urlTrack.removeAttribute('aria-valuenow');
    if (mode !== 'det') {
      el.urlFill.style.width = '';
      el.urlPct.textContent = '';
      linkUI.pctShown = -1;
    }
    window.Motion.cancel(el.urlStage);
    if (cfg('motion.status')) {
      window.Motion.status(el.urlStage, label, { persist: true, caret: false, intensity: 0.9 });
    } else {
      el.urlStage.textContent = label;
    }
  }

  function linkPct(p) {
    const v = clamp(Math.round(p), 0, 100);
    el.urlTrack.dataset.mode = 'det';
    urlDots.set(null);
    el.urlFill.style.width = `${v}%`;
    el.urlTrack.setAttribute('aria-valuenow', String(v));
    el.urlTrack.setAttribute('aria-valuetext', `${el.urlStage.textContent || 'Importando'}, ${v}%`);
    if (v === linkUI.pctShown) return;
    const prev = linkUI.pctShown < 0 ? '' : `${linkUI.pctShown}%`;
    const next = `${v}%`;
    const now = performance.now();
    if (cfg('motion.rateTick') && !window.Motion.reduced() && now - linkUI.pctAt > 110) {
      linkUI.pctAt = now;
      window.Motion.digitTick(el.urlPct, prev, next, 1);
    } else if (now - linkUI.pctAt > 60 || v === 100) {
      linkUI.pctAt = now;
      window.Motion.cancel(el.urlPct);
      el.urlPct.textContent = next;
    }
    linkUI.pctShown = v;
  }

  function linkClear() {
    el.urlProg.hidden = true;
    urlDots.set(null);
    el.urlProg.removeAttribute('data-out');
    window.Motion.cancel(el.urlStage);
    el.urlStage.textContent = '';
    el.urlPct.textContent = '';
    el.urlFill.style.width = '0%';
    el.urlTrack.removeAttribute('aria-valuenow');
    el.urlTrack.removeAttribute('aria-valuetext');
    linkUI.pctShown = -1;
  }

  function linkResetPreview() {
    linkUI.meta = null;
    linkAuthAction();
    el.urlPreview.hidden = true;
    linkSyncImportButton();
    el.urlTitle.textContent = '—';
    el.urlTitle.removeAttribute('title');
    el.urlByline.textContent = '—';
    el.urlByline.removeAttribute('title');
    el.urlDuration.textContent = '—';
    el.urlDuration.removeAttribute('title');
    el.urlSource.textContent = 'yt-dlp';
    el.urlSource.removeAttribute('title');
    el.urlThumb.removeAttribute('src');
    el.urlThumbWrap.classList.remove('has-image');
  }

  function linkShowPreview(meta) {
    linkUI.meta = meta;
    el.urlPreview.hidden = false;
    linkSyncImportButton();
    el.urlTitle.textContent = meta.title || 'Áudio sem título';
    el.urlTitle.title = meta.title || '';
    const byline = meta.uploader || meta.channel || 'Autor/canal não informado';
    const source = meta.extractor || meta.site || 'yt-dlp';
    el.urlByline.textContent = byline;
    el.urlByline.title = byline;
    el.urlSource.textContent = source;
    el.urlSource.title = source;
    el.urlDuration.textContent = meta.duration != null ? fmtClock(meta.duration) : '—';
    el.urlDuration.title = meta.duration != null ? `Duração: ${fmtClock(meta.duration)}` : 'Duração desconhecida';
    if (meta.thumbnail) {
      el.urlThumb.src = meta.thumbnail;
      el.urlThumbWrap.classList.add('has-image');
    } else {
      el.urlThumb.removeAttribute('src');
      el.urlThumbWrap.classList.remove('has-image');
    }
  }

  /* duração de mídia remota: independente da preferência de régua/timeline */
  const fmtClock = Core.fmtClock;

  function linkSettle(op) {
    /* Timers/animations de um resultado antigo não podem limpar o progresso de
       uma nova análise iniciada logo em seguida. Todos os callbacks conferem op. */
    urlDots.set(null);
    if (window.Motion.reduced() || !cfg('motion.status')) {
      el.urlStage.textContent = 'Pronto';
      setTimeout(() => { if (linkIsCurrent(op)) linkClear(); }, 700);
      return;
    }
    window.Motion.status(el.urlStage, 'Pronto', {
      hold: 1100,
      caret: false,
      intensity: 0.9,
      onDone: () => { if (linkIsCurrent(op)) linkClear(); },
    });
    setTimeout(() => { if (linkIsCurrent(op)) el.urlProg.dataset.out = '1'; }, 1250);
  }

  function linkIdle(op = null) {
    if (op != null && !linkIsCurrent(op)) return false;
    linkUI.ctrl = null;
    linkSetBusy(false);
    return true;
  }

  function linkFail(msg, keepPreview = true, op = null) {
    if (op != null && !linkIsCurrent(op)) return false;
    linkIdle(op);
    linkClear();
    if (!keepPreview) linkResetPreview();
    linkMsg(msg, 'err');
    status('Importação por link interrompida');
    if (!state.loaded) dot('idle');
    return true;
  }

  const netFail = (err) => {
    const m = String((err && err.message) || err);
    if (err && err.name === 'AbortError') return 'Importação cancelada.';
    if (err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(m)) {
      return 'O servidor do VARISPEED não respondeu. Abra o VARISPEED pelo atalho e tente de novo.';
    }
    return m;
  };

  async function analyzeUrl(raw, opts = {}) {
    if (linkUI.busy) return false;
    const parsed = window.RemoteImport.parse(raw);
    if (!parsed.ok) {
      if (!opts.silent) {
        el.url.setAttribute('aria-invalid', 'true');
        linkFail(parsed.error, false);
      }
      return false;
    }

    linkMsg('');
    linkResetPreview();
    const { op, ctrl } = linkBegin('analyze');
    if (!state.loaded) dot('busy');
    linkStage('Obtendo informações', 'indet', 'double');

    try {
      const meta = await window.RemoteImport.info(parsed.url, ctrl.signal);
      if (!linkIsCurrent(op)) return false;
      linkShowPreview({ ...meta, requestUrl: parsed.url });
      linkMsg('');
      linkClear();
      status('Link analisado. Confirme a importação');
      if (!state.loaded) dot('idle');
      linkIdle(op);
      return true;
    } catch (err) {
      if (!linkIsCurrent(op)) return false;
      linkFail(netFail(err), false, op);
      linkAuthAction(err);
      return false;
    }
  }

  async function useBrowserSession() {
    if (linkUI.busy) return;
    if (PO_TOKEN_CODES.has(linkUI.authErrorCode)) {
      linkAuthAction();
      await analyzeUrl(el.url.value);
      return;
    }
    await loginFromLink();
  }

  /* Login de um botão pela barra: abre a janela, espera a conta entrar e tenta
     o mesmo link de novo, sem passar pelas Configurações. */
  async function loginFromLink() {
    const parsed = window.RemoteImport.parse(el.url.value);
    if (!parsed.ok) {
      el.url.setAttribute('aria-invalid', 'true');
      linkFail(parsed.error, false);
      return;
    }
    linkAuthAction();
    linkMsg('');
    const { op, ctrl } = linkBegin('auth');
    if (!state.loaded) dot('busy');
    linkStage('Abrindo a janela de login', 'indet', 'double');
    try {
      const result = await window.RemoteImport.youtubeLogin({
        signal: ctrl.signal,
        onUpdate: (next) => {
          if (linkIsCurrent(op) && next.login_open) linkStage(`Aguardando login no ${next.browser || 'navegador'}`, 'indet', 'double');
        },
      });
      if (!linkIsCurrent(op)) return;
      // Com a sessão vencida o arquivo antigo continua lá, então connected não basta.
      if (!result.connected || result.expired) {
        linkFail(result.error || 'O login foi fechado antes de terminar.', false, op);
        linkAuthAction({ code: 'authentication_required' });
        return;
      }
      if (cfg('remote.authBrowser') !== 'off') window.Settings.set('remote.authBrowser', 'off');
      linkClear();
      linkIdle(op);
      status('Conta do YouTube conectada. Tentando o link de novo');
      await analyzeUrl(parsed.url);
    } catch (error) {
      if (!linkIsCurrent(op)) return;
      linkFail(error?.name === 'AbortError' ? 'Login cancelado.' : netFail(error), false, op);
      linkAuthAction({ code: 'authentication_required' });
    }
  }

  async function importRemoteAudio() {
    if (linkUI.busy) return;
    if (!linkUI.meta || !linkUI.meta.requestUrl) {
      const ok = await analyzeUrl(el.url.value);
      if (!ok || !linkUI.meta) return;
    }

    const requestUrl = linkUI.meta.requestUrl;
    if (linkUI.importedUrl === requestUrl) {
      status('Este áudio já foi importado');
      linkSyncImportButton();
      return;
    }

    const known = window.MediaLibrary?.find({ sourceType: 'remote', sourceUrl: requestUrl });
    if (!known && !await longAudioOk(linkUI.meta.duration)) return;
    if (linkUI.busy || linkUI.meta?.requestUrl !== requestUrl) return; // o link mudou enquanto perguntava

    cancelLibraryDownload();
    /* O token nasce no início da aquisição remota, não só na decodificação.
       Assim, um arquivo local escolhido enquanto o download está em curso tem
       prioridade e o resultado remoto antigo não pode sobrescrevê-lo. */
    const mediaToken = nextMediaIntent();
    linkMsg('');
    const { op, ctrl } = linkBegin('import');
    scope.t0 = performance.now();
    if (!state.loaded) dot('busy');
    // Um link que já está na Biblioteca volta com os ajustes de lá e, com o áudio guardado, sem baixar.
    saveActiveState();
    const saved = window.MediaLibrary?.find({ sourceType: 'remote', sourceUrl: requestUrl }) || null;
    linkStage('Baixando áudio', 'indet');

    try {
      const kept = saved && await window.MediaLibrary.media(saved.id);
      if (!linkIsCurrent(op)) return;
      const result = kept ? { blob: kept, filename: kept.name || saved.fileName, size: kept.size } : await window.RemoteImport.audio(requestUrl, {
        signal: ctrl.signal,
        authenticated: Boolean(linkUI.meta?.auth_required),
        onStart: ({ total }) => { if (linkIsCurrent(op)) linkStage('Baixando áudio', total > 0 ? 'det' : 'indet'); },
        onProgress: ({ received, total }) => {
          if (linkIsCurrent(op) && total > 0) linkPct((received / total) * 100);
        },
      });
      if (!linkIsCurrent(op)) return;

      if (lyrics?.busy) linkStage('Esperando o vídeo ficar pronto', 'indet');
      await videoDone();
      if (!linkIsCurrent(op)) return;
      linkStage('Decodificando', 'indet');
      await new Promise((ok) => requestAnimationFrame(ok));
      if (!linkIsCurrent(op)) return;

      const meta = linkUI.meta || {};
      const fallback = `${meta.title || 'audio'}.${(result.filename.split('.').pop() || 'audio')}`;
      const name = result.filename || fallback;
      let outOfMemory = false;
      let position = 0;
      const done = await ingest(result.blob, name, result.size, mediaToken, {
        silentBusy: true,
        prepare: saved ? () => { position = applySaved(saved); } : undefined,
        thumbnail: meta.thumbnail || '',
        byline: meta.artist || meta.uploader || meta.channel || '',
        onOutOfMemory: () => { outOfMemory = true; },
      });
      if (!linkIsCurrent(op)) return;
      if (done === null) {
        linkIdle(op);
        linkClear();
        return;
      }
      if (!done) throw new Error(outOfMemory
        ? 'O áudio foi baixado, mas falta memória para abrir no navegador. Feche outras abas ou use um áudio menor.'
        : 'O áudio foi obtido, mas o navegador não conseguiu decodificar esse formato.');

      const entry = {
        title: meta.title || name.replace(/\.[^.]+$/, ''),
        fileName: name,
        sourceType: 'remote',
        sourceUrl: requestUrl,
        sourceLabel: meta.extractor || meta.extractorKey || 'LINK',
        sourceAuthRequired: Boolean(meta.auth_required),
        byline: meta.uploader || meta.channel || meta.artist || '',
        thumbnail: meta.thumbnail || '',
        size: state.meta.size,
        duration: state.meta.duration,
        sampleRate: state.meta.sampleRate,
        channels: state.meta.channels,
        rate: state.rate,
        ...effectValues(),
        position,
      };
      // Na lista, mas sem o áudio guardado: aproveita o download para guardar.
      if (saved && !kept) {
        await window.MediaLibrary.record({ id: saved.id, sourceType: 'remote', sourceUrl: requestUrl, fileName: name, size: state.meta.size }, result.blob);
        if (!linkIsCurrent(op)) return;
      }
      setLibraryDraft(entry, result.blob);
      if (cfg('library.autoAdd')) await addCurrentToLibrary({ automatic: true });

      linkUI.importedUrl = requestUrl;
      linkIdle(op);
      linkMsg('');
      linkSettle(op);
    } catch (err) {
      if (!linkIsCurrent(op)) return;
      linkFail(netFail(err), true, op);
      linkAuthAction(err);
    }
  }

  /* Reabertura a partir da biblioteca. Arquivos mantidos na sessão reutilizam
     o Blob; links são obtidos novamente pelo mesmo cliente remoto. A física e
     a apresentação do grafo não participam do motor de áudio. */
  // Escolher outra música desiste do download da anterior.
  let libraryDownload = null;
  function cancelLibraryDownload() {
    if (!libraryDownload) return false;
    nextMediaIntent();
    libraryDownload.abort();
    return true;
  }

  /* Põe na música aberta a velocidade, os efeitos e a posição salvos. */
  function applySaved(item, { fromStart = false } = {}) {
    setRate(Number.isFinite(item.rate) ? item.rate : state.rate);
    setEffects({ reverb: item.reverb, bass: item.bass, spin: item.spin });
    const saved = Number(item.position) || 0;
    const position = fromStart || saved > state.meta.duration - 1 ? 0 : saved;
    if (position > 0) seek(position);
    return position;
  }

  async function openLibraryMedia({ item, blob, relinked = false, fromStart = false }) {
    if (!item || videoHolds()) return false;
    if (linkUI.busy) linkAbort();

    const intent = nextMediaIntent();
    let mediaBlob = blob;
    let fileName = blob && blob.name ? blob.name : item.fileName;
    let fileSize = blob ? blob.size : item.size;
    let restorePosition = 0;

    try {
      if (!mediaBlob && item.sourceType === 'remote' && item.sourceUrl) {
        status(`Baixando: ${item.title}`);
        const download = new AbortController();
        libraryDownload = download;
        const result = await window.RemoteImport.audio(item.sourceUrl, {
          signal: download.signal,
          authenticated: Boolean(item.sourceAuthRequired),
        }).finally(() => { if (libraryDownload === download) libraryDownload = null; });
        if (intent !== mediaIntent) return false;
        mediaBlob = result.blob;
        fileName = result.filename || fileName;
        fileSize = result.size;
      }

      if (!mediaBlob) {
        status('Localize o arquivo para abrir esta música');
        return false;
      }

      const done = await ingest(mediaBlob, fileName || item.title, fileSize, intent, {
        thumbnail: item.thumbnail || '',
        title: item.title,
        byline: item.byline || '',
        prepare: () => { restorePosition = applySaved(item, { fromStart }); },
      });
      if (done !== true) return false;

      // Só o que mudou: favorita e categoria podem ter sido alteradas durante o
      // download, e uma música removida nesse meio tempo não volta.
      const known = window.MediaLibrary.items.some((entry) => entry.id === item.id);
      if (!known && !relinked) {
        const { id, ...reAddable } = item;
        setLibraryDraft({ ...reAddable, rate: state.rate, ...effectValues() }, mediaBlob);
        status(`Aberto: ${item.title}`);
        return true;
      }
      const storedItem = await window.MediaLibrary.record({
        ...(known ? { id: item.id, sourceType: item.sourceType, sourceUrl: item.sourceUrl } : item),
        fileName: fileName || item.fileName,
        size: state.meta.size,
        duration: state.meta.duration,
        sampleRate: state.meta.sampleRate,
        channels: state.meta.channels,
        rate: state.rate,
        ...effectValues(),
        position: restorePosition,
      }, mediaBlob);
      if (intent !== mediaIntent) return false;
      setLibraryDraft(storedItem || item, mediaBlob);

      linkUI.importedUrl = item.sourceType === 'remote' ? item.sourceUrl : null;
      linkSyncImportButton();
      status(`Aberto da Biblioteca: ${item.title}`);
      return true;
    } catch (err) {
      if (intent !== mediaIntent) return false; // já é outra música
      status(err && err.message ? err.message : 'Não foi possível abrir esta música');
      return false;
    }
  }

  const linkAbort = () => {
    const restoreFocus = document.activeElement === el.urlCancel;
    clearTimeout(linkUI.pasteTimer);
    linkUI.pasteTimer = 0;
    linkUI.pastePending = false;
    const ctrl = linkUI.ctrl;
    const wasBusy = linkUI.busy;
    const wasImporting = wasBusy && linkUI.phase === 'import';
    ++linkUI.op;
    /* AbortController cancela fetch/stream, mas não decodeAudioData já iniciado.
       Invalidar também a intenção de mídia impede commit depois de um cancelamento. */
    if (wasImporting) nextMediaIntent();
    if (ctrl) ctrl.abort();
    linkUI.ctrl = null;
    linkSetBusy(false);
    linkClear();
    if (wasBusy) {
      if (!state.loaded) dot('idle');
      status('Importação por link cancelada');
    }
    if (restoreFocus && !el.linkbar.hidden) el.url.focus({ preventScroll: true });
  };

  /* ── modal de importação ───────────────────────────────
     O header expõe apenas uma entrada. Arquivo local e link são
     as duas escolhas do mesmo modal, que abre e fecha pelo
     Modal.show/hide (com animação). Ele não altera a linkbar nem
     o motor de áudio até uma das opções ser escolhida. */
  // Sem modal.js (servidor antigo), o modal só aparece e some.
  const modalApi = () => window.Modal || {
    show: (layer) => { layer.hidden = false; },
    hide: (layer) => { layer.hidden = true; },
    isOpen: (layer) => !layer.hidden,
  };
  const importIsOpen = () => modalApi().isOpen(el.importMenu);
  // Com um diálogo aberto, atalhos e colar não mexem no que está atrás dele.
  const dialogOpen = () => importIsOpen() || modalApi().isOpen(document.getElementById('libraryCategoryDialogLayer'));
  let importTrigger = el.btnImport;
  function importMenuOpen(on, { restoreFocus = false } = {}) {
    if (on === importIsOpen()) return;
    if (on) modalApi().show(el.importMenu); else modalApi().hide(el.importMenu);
    el.btnImport.setAttribute('aria-expanded', String(on));
    el.btnEmptyImport.setAttribute('aria-expanded', String(on));
    if (on) el.importFile.focus({ preventScroll: true });
    else if (restoreFocus && importTrigger?.isConnected) importTrigger.focus({ preventScroll: true, focusVisible: false });
  }
  el.btnEmptyImport.addEventListener('click', () => {
    importTrigger = el.btnEmptyImport;
    importMenuOpen(true);
  });
  el.btnImport.addEventListener('click', () => {
    importTrigger = el.btnImport;
    importMenuOpen(!importIsOpen());
  });
  // Atalho da antiga lista: ↓ abre em Arquivo local e ↑ abre em Link.
  el.btnImport.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    importTrigger = el.btnImport;
    importMenuOpen(true);
    if (e.key === 'ArrowUp') el.importLink.focus({ preventScroll: true });
  });
  el.importClose.addEventListener('click', () => importMenuOpen(false, { restoreFocus: true }));
  el.importFile.addEventListener('click', () => {
    importMenuOpen(false);
    window.MediaLibrary?.hide();
    if (!el.linkbar.hidden) linkOpen(false);
    el.file.click();
  });
  el.importLink.addEventListener('click', () => {
    importMenuOpen(false);
    window.MediaLibrary?.hide();
    linkOpen(true);
  });
  el.importMenu.addEventListener('keydown', (e) => {
    const options = [el.importFile, el.importLink];
    const i = options.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      // Fecha só o modal; a Biblioteca ou a barra de link por trás continuam.
      e.preventDefault();
      e.stopPropagation();
      importMenuOpen(false, { restoreFocus: true });
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      options[(Math.max(i, 0) + step + options.length) % options.length].focus();
    } else if (e.key === 'Tab') {
      // O foco fica dentro do modal enquanto ele está aberto.
      const focusable = [el.importClose, el.importFile, el.importLink];
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  });
  // Clicar fora do quadro fecha.
  el.importMenu.addEventListener('pointerdown', (e) => {
    if (e.target === el.importMenu) importMenuOpen(false, { restoreFocus: true });
  });

  el.urlThumb.addEventListener('load', () => el.urlThumbWrap.classList.add('has-image'));
  el.urlThumb.addEventListener('error', () => el.urlThumbWrap.classList.remove('has-image'));
  el.urlClose.addEventListener('click', () => linkOpen(false));
  el.urlCancel.addEventListener('click', linkAbort);
  el.urlGo.addEventListener('click', () => analyzeUrl(el.url.value));
  el.urlAuth?.addEventListener('click', useBrowserSession);
  el.urlImport.addEventListener('click', importRemoteAudio);
  el.url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (linkUI.meta) importRemoteAudio(); else analyzeUrl(el.url.value);
    }
  });
  el.url.addEventListener('paste', () => {
    linkUI.pastePending = true;
  });
  el.url.addEventListener('input', (e) => {
    /* Qualquer edição invalida o preview anterior. A autoanálise é agendada
       somente para o input que veio do paste; se o usuário continuar digitando
       antes dos 180 ms, o timer é cancelado e não analisa uma URL intermediária. */
    clearTimeout(linkUI.pasteTimer);
    linkUI.pasteTimer = 0;
    linkResetPreview();
    linkMsg('');
    const fromPaste = e.inputType === 'insertFromPaste' || linkUI.pastePending;
    linkUI.pastePending = false;
    if (fromPaste) {
      linkUI.pasteTimer = setTimeout(() => {
        linkUI.pasteTimer = 0;
        analyzeUrl(el.url.value, { silent: true });
      }, 180);
    }
  });
  el.url.addEventListener('focus', () => {
    if (!window.matchMedia || !window.matchMedia('(max-width: 640px)').matches) return;
    setTimeout(() => {
      if (document.activeElement === el.url) el.url.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, 90);
  });

  /* ── atalhos ────────────────────────────────────────── */
  document.addEventListener('click', (e) => {
    /* Clique de ponteiro não deve deixar uma ação armada para o próximo Espaço.
       `detail === 0` identifica ativações de teclado/programáticas: nelas o foco
       permanece, preservando a navegação acessível e o comportamento nativo.
       Campos editáveis e sliders ficam fora desta política porque dependem do
       foco para digitação e ajuste contínuo. */
    if (e.detail === 0 || !(e.target instanceof Element)) return;
    const actionSelector = [
      'button',
      'a[href]',
      'summary',
      '[role="button"]',
      '[role="option"]',
      '[role="menuitem"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="tab"]',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');
    // Só solta o próprio botão clicado: se o clique abriu um modal, o foco já é dele.
    const hit = e.target.closest(actionSelector);
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !hit || active !== hit) return;
    // Na lista de músicas o foco fica na linha, para as setas e o Enter seguirem dela.
    if (active.closest('#libraryTracks')) return;
    if (active.matches('input, textarea, select, [contenteditable="true"], [role="slider"]')) return;
    active.blur();
  });

  function canScroll(node) {
    if (document.documentElement.scrollHeight > window.innerHeight + 1 && !state.focus && !lyrics.isOpen) return true;
    for (let box = node; box && box !== document.body; box = box.parentElement) {
      if (box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY)) return true;
    }
    return false;
  }
  document.addEventListener('keydown', (e) => {
    const target = e.target instanceof Element ? e.target : document.activeElement;
    if (e.key === 'Escape') {
      // Uma camada por vez: preventDefault avisa a Biblioteca que o Esc já foi usado.
      if (importIsOpen()) { e.preventDefault(); importMenuOpen(false, { restoreFocus: true }); return; }
      if (window.Settings.isOpen()) { e.preventDefault(); window.Settings.escape(); return; }
      if (lyrics.isOpen) { e.preventDefault(); lyrics.back(); return; }
      if (state.focus) { e.preventDefault(); focusOff(); return; }
      if (!el.linkbar.hidden) { e.preventDefault(); linkOpen(false); return; }
    }
    if (e.defaultPrevented || dialogOpen()) return;
    const field = target?.closest?.('input, textarea, select, [contenteditable="true"], [role="slider"]');
    // Um botão em foco só usa Espaço e Enter; em janelas e menus, todas as teclas são deles.
    const button = target?.closest?.('button, a[href], [role="button"]');
    const interactive = field || (button && (/^( |Enter)$/.test(e.key) || button.closest('#cfg, .modal, [role="menu"], .library-tutorial')));
    // Ctrl+0, Alt+← e outros são do navegador. AltGr também liga ctrl e alt, mas
    // é como alguns teclados digitam [ e ].
    const shortcut = (e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState('AltGraph');
    // No slider do editor só as teclas que o movem são dele; O e Espaço seguem valendo.
    const slider = target?.matches?.('input[type="range"]') && !target.closest('#cfg');
    // Nas barras de tempo, ← e → andam o mesmo passo do resto do app.
    const owned = target?.matches?.('.scrub') ? /^(ArrowUp|ArrowDown|Page|Home|End)/ : /^(Arrow|Page|Home|End)/;
    if (shortcut || (slider ? owned.test(e.key) : interactive)) return;
    // Exportar, trecho e presets mexem em algo que a Biblioteca e a letra não mostram.
    if ((libraryViewOpen || lyrics.isOpen) && /^[eabx1-8]$/i.test(e.key)) return;
    // Gerando um vídeo, só o Esc vale: fechar a letra sem querer jogaria tudo fora.
    if (lyrics.busy) return;
    const sk = (seconds = cfg('tl.seek')) => Math.max(0.1, seconds) * (state.rate / 100);
    switch (e.key) {
      case ' ': e.preventDefault(); if (!e.repeat && state.loaded) toggle(); break;
      case 'ArrowLeft': if (state.loaded) { e.preventDefault(); seek(state.audio.currentTime - sk(e.shiftKey ? 1 : undefined)); } break;
      case 'ArrowRight': if (state.loaded) { e.preventDefault(); seek(state.audio.currentTime + sk(e.shiftKey ? 1 : undefined)); } break;
      case 'ArrowUp': case 'ArrowDown':
        if (window.Settings.isOpen() || canScroll(target)) break; // aqui as setas rolam a tela
        e.preventDefault();
        nudgeVolume(e.key === 'ArrowUp' ? 5 : -5);
        break;
      case 'f': case 'F': if (!e.repeat) toggleFocus(); break;
      case 't': case 'T': if (!e.repeat) toggleLyrics(); break;
      case 'v': case 'V': if (e.repeat) break; if (lyrics.isOpen) lyrics.toggleView(e.shiftKey ? -1 : 1); else stepVisualizer(e.shiftKey ? -1 : 1); break;
      case '+': case '=': case '-': if (lyrics.isOpen) { e.preventDefault(); lyrics.resize(e.key === '-' ? -1 : 1); } break;
      case 'n': case 'N': if (!e.repeat && libraryViewOpen) nextTrack(); break;
      case 'p': case 'P': if (!e.repeat && libraryViewOpen) previousTrack(); break;
      case '[': case '{': setRate(state.rate - rateStep(e.shiftKey), { step: true }); break;
      case ']': case '}': setRate(state.rate + rateStep(e.shiftKey), { step: true }); break;
      case '0': setRate(100, { step: true }); break;
      case 'e': case 'E': if (!e.repeat && !el.btnExport.disabled) el.btnExport.click(); break;
      case 'o': case 'O': if (!e.repeat) compare(true); break;
      case 'a': case 'A': markRegionStart(); break;
      case 'b': case 'B': markRegionEnd(); break;
      case 'x': case 'X': clearRegion(); break;
      case 'l': case 'L': if (state.loaded) toggleLoop(); break;
      case 'm': case 'M': toggleMute(); break;
      case '?': e.preventDefault(); lyrics.close({ restoreFocus: false }); if (state.focus) focusOff(); window.Settings.openSection('keys'); break;
      case ',': e.preventDefault(); lyrics.close({ restoreFocus: false }); if (state.focus) focusOff(); window.Settings.toggle(); break;
      default:
        // 1 a 8 escolhem o preset daquela posição.
        if (/^[1-8]$/.test(e.key)) el.presets[+e.key - 1]?.click();
    }
  });

  /* ── teclas de mídia ──────────────────────────────────
     Botões de tocar e pausar do teclado, do fone e da tela de bloqueio, com o
     nome e a capa da música. */
  function syncMediaSession() {
    if (!navigator.mediaSession || !window.MediaMetadata) return;
    const cover = state.meta.thumbnail;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: state.meta.title,
        artist: state.meta.byline || 'VARISPEED',
        artwork: cover ? [{ src: cover }] : [],
      });
    } catch (_) { /* capa com endereço que o navegador não aceita */ }
  }
  function syncMediaPosition() {
    if (!navigator.mediaSession?.setPositionState || !state.loaded) return;
    const { duration } = state.meta;
    try {
      navigator.mediaSession.setPositionState({
        duration, playbackRate: state.rate / 100, position: clamp(state.audio.currentTime || 0, 0, duration),
      });
    } catch (_) { /* duração que o navegador não aceita */ }
  }
  if (navigator.mediaSession) {
    const handlers = {
      seekto: (e) => { if (state.loaded) seek(e.seekTime); },
      play: () => play(),
      pause: () => pause(),
      stop: () => stop(),
      previoustrack: previousTrack,
      nexttrack: nextTrack,
    };
    for (const [action, run] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(action, run); } catch (_) { /* ação sem suporte */ }
    }
  }

  /* ── aplicação das configurações ─────────────────────── */
  function applyAll() {
    setTheme(resolveTheme(), true);
    el.root.dataset.density = cfg('ui.density');
    el.sbarItems.forEach((n) => { n.hidden = !cfg('ui.hints'); });
    window.Motion.configure({
      level: cfg('motion.level'),
      scale: cfg('motion.scale'),
      intensity: cfg('motion.intensity') / 100,
    });
    el.root.dataset.motion = window.Motion.reduced() ? 'reduced' : 'full';
    window.Dots.wake();
    lyrics?.viewChanged();
    el.scopeWrap.hidden = !cfg('scope.on');
    // No modo foco, só o osciloscópio deixa margem (styles.css).
    el.focus.dataset.visualizer = cfg('scope.visualizer');
    const scopeName = visualizerName().toLowerCase();
    el.fVisualizer.value = cfg('scope.visualizer');
    el.scopeWrap.title = `Ampliar ${scopeName} (V troca a visualização)`;
    el.scopeWrap.setAttribute('aria-label', `Ampliar ${scopeName}`);
    popState(!!(pop.win && !pop.win.closed));
    if (!cfg('scope.on') && state.focus) focusOff();
    el.fScrub.disabled = !state.loaded;
    applyRateBounds();
    renderReadouts();
    resize();
  }

  /* Outras áreas (Configurações, Sistema etc.) podem pedir o mesmo
     feedback sem conhecer a status bar nem duplicar a engine de motion. */
  document.addEventListener('varispeed:status', (e) => {
    const d = e.detail || {};
    const text = String(d.text || '');
    if (!text) return;
    if (d.persist) status(text, d.motion || {});
    else flash(text, Object.assign({}, d.motion || {}, {
      lead: d.lead || '',
      hold: Number.isFinite(d.hold) ? d.hold : 1450,
    }));
  });

  /* “Testar” de cada grupo: demonstra o efeito no próprio contexto */
  document.addEventListener('cfg:test', (e) => {
    if (e.detail === 'motion') {
      flash('Amostra de movimento', { lead: 'Teste: ', hold: 1600 });
      if (cfg('motion.rateTick')) {
        const nx = clamp(state.rate + rateStep(false), rateMin(), rateMax());
        if (nx !== state.rate) tickRateValue(rateText(state.rate), rateText(nx), nx - state.rate);
      }
    }
    if (e.detail === 'scope') {
      const back = el.scopeWrap.dataset.state || 'idle';
      dot('busy');
      scope.t0 = performance.now();
      setTimeout(() => { dot(back); repaintScope(); }, 1200);
    }
  });

  document.addEventListener('cfg:imported', (e) => {
    const n = Number(e.detail);
    if (n < 0) status('Este arquivo não é de ajustes do VARISPEED');
    else if (n === 0) status('Nada mudou: os ajustes já são estes');
    else status(`${n} ajuste${n === 1 ? '' : 's'} do arquivo aplicado${n === 1 ? '' : 's'}`);
  });

  /* ── init ───────────────────────────────────────────── */
  el.waveHost.classList.add('is-empty');
  el.root.dataset.media = 'empty';
  const remembered = readLastRate();
  if (Number.isFinite(remembered) && cfg('load.rememberRate')) state.rate = remembered;
  applyAll();
  window.Settings.mount({
    diagnostics: () => {
      const graphPerf = window.MediaLibrary?.performance;
      return {
        ctxRate: scope.ac ? `${(scope.ac.sampleRate / 1000).toFixed(1)} kHz` : '—',
        latency: scope.ac && scope.ac.baseLatency ? `${(scope.ac.baseLatency * 1000).toFixed(1)} ms` : '—',
        fftSize: scope.an ? String(scope.an.fftSize) : '—',
        fps: perf.fps ? `${perf.fps}/s` : '—',
        graphFps: graphPerf?.fps ? `${graphPerf.fps}/s` : '—',
        graphPhysics: graphPerf ? `${graphPerf.physicsMs.toFixed(2)} ms` : '—',
        graphRender: graphPerf ? `${graphPerf.renderMs.toFixed(2)} ms` : '—',
        graphZoomLatency: graphPerf ? `${graphPerf.zoomLatencyMs.toFixed(2)} ms` : '—',
        graphZoomFrame: graphPerf ? `${graphPerf.zoomFrameMs.toFixed(2)} ms` : '—',
        graphZoomCamera: graphPerf ? `${graphPerf.zoomCameraMs.toFixed(3)} ms` : '—',
        graphZoomSettle: graphPerf ? `${graphPerf.zoomSettleMs.toFixed(1)} ms` : '—',
        graphZoomDropped: graphPerf ? String(graphPerf.zoomDroppedFrames) : '—',
        graphInputDelay: graphPerf ? `${graphPerf.inputDelayMs.toFixed(2)} ms` : '—',
        graphMissedFrames: graphPerf ? String(graphPerf.missedFrameSlots) : '—',
        graphLongTasks: graphPerf ? `${graphPerf.longTaskCount} (${graphPerf.longTaskMs.toFixed(1)} ms)` : '—',
        motion: window.Motion.reduced() ? 'reduzido' : cfg('motion.level') === 'discreet' ? 'discreto' : 'completo',
      };
    },
    captureGraphPerformance: async ({ durationMs = 8000 } = {}) => {
      flash('Diagnóstico do grafo: use o zoom, arraste o mapa e mova uma categoria', {
        hold: durationMs + 500,
      });
      return window.MediaLibrary.measurePerformance({ durationMs });
    },
  });
  syncRemoteAuth();
  window.MediaLibrary?.mount({
    onInterrupt: cancelLibraryDownload,
    captureState: () => ({
      rate: state.rate,
      ...effectValues(),
      position: savedPosition(),
    }),
    onViewChange: (open) => {
      libraryViewOpen = open;
      if (open) {
        // Um download em curso continua; a barra só sai da frente.
        linkParked = linkUI.busy && !el.linkbar.hidden;
        if (linkParked) el.linkbar.hidden = true;
        else if (!el.linkbar.hidden) linkOpen(false);
        importMenuOpen(false);
        window.Settings.close();
        el.root.dataset.view = 'library';
      } else {
        delete el.root.dataset.view;
        if (linkParked && (linkUI.busy || !el.urlMsg.hidden)) el.linkbar.hidden = false;
        linkParked = false;
      }
      syncLibraryAdd();
      syncLibraryTransport();
    },
    onChange: handleLibraryChange,
    onOpen: openLibraryMedia,
    // Com só tocar, uma música que já começou (reprodução automática) continua.
    onTogglePlay: (onlyPlay = false) => {
      if (!state.loaded) return;
      if (!onlyPlay) toggle(); else if (!state.playing) play();
    },
    onImport: () => { importTrigger = el.btnImport; importMenuOpen(true); },
  });
  window.Settings.on((keys = []) => {
    if (keys.includes('load.rememberRate')) {
      if (cfg('load.rememberRate')) writeLastRate(state.rate);
      else clearLastRate();
    }
    if (keys.includes('remote.authBrowser')) syncRemoteAuth({ notify: true });
    applyAll();
    if (keys.includes('export.format')) { syncExportKind(); renderExportSummary(); }
    syncLibraryAdd();
  });
  status('Pronto para importar um áudio');
})();
