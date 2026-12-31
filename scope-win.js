/* ═════════════════════════════════════════════════════════
   VARISPEED — janela independente do osciloscópio
   Espelho visual: nenhuma reprodução, nenhuma análise e
   nenhuma fonte de áudio aqui. Cada quadro é pedido à sessão
   principal e desenhado pelo mesmo renderizador.
   ═════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const canvas = document.getElementById('scopeWin');
  const note = document.getElementById('winNote');
  const view = window.ScopeView.create(canvas, { compactHorizontal: true });

  const host = window.opener;
  let frame = { state: 'idle', samples: null, stereo: null, ts: 0, t0: 0, mediaKey: '' };
  let opts = {
    visualizer: 'waveform', gain: 1, mode: 'columns', smooth: 0.5,
    vectorTrail: 0.86, vectorSize: 1.15, vectorDensity: 1,
  };
  let lastMsg = 0;
  const ORIGIN = window.location.protocol === 'file:' ? '*' : window.location.origin;

  const post = (msg) => {
    try { if (host && !host.closed) host.postMessage(msg, ORIGIN); } catch (e) { /* sem canal */ }
  };

  window.addEventListener('message', (e) => {
    // Só a sessão principal do próprio app (mesma origem) manda quadros.
    if (ORIGIN === '*' ? e.source !== host : e.origin !== ORIGIN) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'tempo:frame') {
      lastMsg = performance.now();
      frame = {
        state: d.state, samples: d.samples, stereo: d.stereo, tone: d.tone, groove: d.groove, sound: d.sound,
        moved: d.moved || frame.moved, ts: d.ts, t0: d.t0, mediaKey: d.mediaKey,
      };
      opts = {
        visualizer: d.visualizer, gain: d.gain, mode: d.mode, smooth: d.smooth,
        vectorTrail: d.vectorTrail, vectorSize: d.vectorSize,
        vectorDensity: d.vectorDensity,
      };
      if (d.theme && document.documentElement.dataset.theme !== d.theme) {
        document.documentElement.dataset.theme = d.theme;
        view.invalidateColors();
      }
      if (d.title) document.title = `Visualização: ${d.title}`;
      note.hidden = true;
    } else if (d.type === 'tempo:off') {
      lastMsg = performance.now();
      if (frame.state !== 'idle') frame = { state: 'idle', samples: null, stereo: null, ts: 0, t0: 0, mediaKey: '' };
      note.textContent = 'Visualização desligada nas Configurações.';
      note.hidden = false;
    } else if (d.type === 'tempo:bye') {
      note.textContent = 'A sessão do VARISPEED foi encerrada.';
      note.hidden = false;
      frame = { state: 'idle', samples: null, stereo: null, ts: 0, t0: 0, mediaKey: '' };
    }
  });

  let resizeRaf = 0, resizeSettle = 0, dprMedia = null;
  const scheduleResize = (settle = false) => {
    if (!resizeRaf) {
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        view.resize();
      });
    }
    if (settle) {
      clearTimeout(resizeSettle);
      resizeSettle = setTimeout(() => view.resize(), 140);
    }
  };

  const ro = new ResizeObserver(() => scheduleResize());
  ro.observe(canvas);
  window.addEventListener('resize', () => scheduleResize(true), { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => scheduleResize(true), { passive: true });
  }

  /* Zoom do navegador e troca de monitor podem alterar devicePixelRatio sem
     um resize de layout confiável. Rearmar a media query força o bitmap do
     osciloscópio a acompanhar DPR 1.25/1.5/2.25 etc. */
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
    scheduleResize(true);
  }
  armDprWatcher();
  view.resize(true);

  /* o pedido de quadro é feito pelo próprio ritmo de vídeo desta
     janela — mantém baixa latência sem inundar o canal */
  let lastTurn = 0;
  function loop(ts) {
    // Minimizada, a janela para de pedir quadros: o silêncio desse tempo não conta.
    if (lastMsg && ts - lastTurn > 500) lastMsg = ts;
    lastTurn = ts;
    post({ type: 'tempo:need' });
    view.render({ ...frame, ts }, opts);
    frame.moved = false;
    if (host && host.closed) {
      note.textContent = 'A sessão do VARISPEED foi encerrada.';
      note.hidden = false;
    } else if (lastMsg && ts - lastMsg > 2500) {
      note.textContent = 'Sem resposta da sessão do VARISPEED.';
      note.hidden = false;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  if (!host) {
    note.textContent = 'Abra esta janela pelo botão de visualização de áudio na sessão do VARISPEED.';
    note.hidden = false;
  } else {
    post({ type: 'tempo:hello' });
    window.addEventListener('beforeunload', () => post({ type: 'tempo:closed' }));
  }
})();
