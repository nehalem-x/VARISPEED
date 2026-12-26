/* ═════════════════════════════════════════════════════════
   VARISPEED: areia e disco em relevo
   Duas apresentações do mesmo sinal que o osciloscópio lê.
   Recebem o quadro pronto (core.js calcula o tom e o sulco) e
   só desenham; scope-view.js cuida do tamanho e das cores.
   ═════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const Core = window.VarispeedCore;
  const { clamp } = Core;
  const TAU = Math.PI * 2;

  /* ── areia ─────────────────────────────────────────────
     Cada grão anda até a linha parada mais próxima da placa. Com o som forte
     ele salta mais; no silêncio, fica onde está. As posições não dependem do
     tamanho do quadro, então redimensionar não desmancha a figura. */
  function createSand() {
    const MAX = 14000;
    const xs = new Float32Array(MAX), ys = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) { xs[i] = Math.random(); ys[i] = Math.random(); }
    let now = [2, 5], before = [2, 5], mix = 1;
    let wanted = '', wantedAt = 0, changedAt = 0, last = 0;

    function follow(tone, ts) {
      if (!(tone.level > 0.02)) return;
      const key = `${tone.n},${tone.m}`;
      if (key !== wanted) { wanted = key; wantedAt = ts; }
      // Uma nota precisa durar um pouco: a areia leva tempo para se arrumar.
      const settled = ts - wantedAt > 70 && ts - changedAt > 380;
      if (!settled || key === now.join()) return;
      before = now; now = [tone.n, tone.m]; mix = 0; changedAt = ts;
    }

    function move(count, wide, tall, level, dt) {
      const [n, m] = now, [p, q] = before;
      const pull = Math.min(0.5, 0.16 * level * dt);
      const shake = level * dt;
      // O meio da placa fica no meio do quadro, e a figura sai simétrica.
      const left = (1 - wide) / 2, top = (1 - tall) / 2;
      for (let i = 0; i < count; i++) {
        let x = left + xs[i] * wide, y = top + ys[i] * tall;
        let f = Core.plateHeight(x, y, n, m);
        if (mix < 1) f = f * mix + Core.plateHeight(x, y, p, q) * (1 - mix);
        const e = 0.004;
        let gx = Core.plateHeight(x + e, y, n, m), gy = Core.plateHeight(x, y + e, n, m);
        if (mix < 1) {
          gx = gx * mix + Core.plateHeight(x + e, y, p, q) * (1 - mix);
          gy = gy * mix + Core.plateHeight(x, y + e, p, q) * (1 - mix);
        }
        gx = (gx - f) / e; gy = (gy - f) / e;
        const steep = gx * gx + gy * gy + 4;
        const jump = (0.0016 + 0.016 * Math.min(1, Math.abs(f))) * shake;
        x += clamp((-f * gx / steep) * pull * 2, -0.03, 0.03) + (Math.random() - 0.5) * jump * 2;
        y += clamp((-f * gy / steep) * pull * 2, -0.03, 0.03) + (Math.random() - 0.5) * jump * 2;
        x = (x - left) / wide; y = (y - top) / tall;
        // Quem cai da placa volta em outro lugar; alguns grãos trocam sempre.
        if (x < 0 || x > 1 || y < 0 || y > 1 || Math.random() < 0.0015 * shake) { x = Math.random(); y = Math.random(); }
        xs[i] = x; ys[i] = y;
      }
    }

    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        const live = frame.state === 'live' && frame.tone;
        if (!live && !fresh) return;
        const ts = frame.ts || 0;
        const dt = last ? clamp((ts - last) / 16.7, 0.2, 3) : 1;
        last = ts;
        const count = Math.round(clamp((w * h) / 150, 260, MAX / 2) * clamp(opts.vectorDensity || 1, 0.5, 2));
        const plate = Math.max(h, w * 0.55);
        if (live) {
          follow(frame.tone, ts);
          mix = Math.min(1, mix + dt * 0.06);
          move(count, w / plate, h / plate, clamp(frame.tone.level * (opts.gain || 1), 0, 1), dt);
          ctx.save();
          ctx.globalCompositeOperation = 'destination-out';
          ctx.fillStyle = `rgba(0,0,0,${clamp(1 - Math.pow(0.62, dt), 0.1, 0.9)})`;
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        } else ctx.clearRect(0, 0, w, h);
        const size = clamp(Math.min(w, h) / 520, 0.8, 1.9) * clamp((opts.vectorSize || 1.15) / 1.15, 0.6, 2);
        ctx.fillStyle = color;
        ctx.globalAlpha = live ? 0.85 : 0.55;
        for (let i = 0; i < count; i++) ctx.fillRect(xs[i] * w - size / 2, ys[i] * h - size / 2, size, size);
        ctx.globalAlpha = 1;
      },
    };
  }

  /* ── disco em relevo ───────────────────────────────────
     Os últimos segundos da música, gravados em espiral num disco visto de lado.
     A agulha fica à direita. O disco gira na velocidade em que a música toca, e
     por isso também desacelera na pausa. */
  function createDisc() {
    const LABEL = 0.24;
    let quiet = 0;

    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        const groove = frame.groove;
        if (!groove || (frame.state !== 'live' && !fresh)) return;
        const live = frame.state === 'live';
        const { levels, steps } = groove;
        const small = h < 90;
        const rx = Math.min(w * 0.46, h * 2.3);
        const ry = Math.min(h * 0.4, rx * (w > h ? 0.42 : 0.62));
        const cx = w / 2, cy = h * (small ? 0.58 : 0.55);
        const turns = clamp(Math.floor(ry / (small ? 2.6 : 8)), 3, groove.turns);
        const lift = ry * 0.42 * (opts.gain || 1);

        /* Música moderna fica quase toda no alto: o relevo mostra o que passa da
           média, senão o disco viraria um bloco liso. */
        let sum = 0, heard = 0;
        for (let i = 0; i < turns * steps; i += 3) if (levels[i] > 0) { sum += levels[i]; heard++; }
        const mean = heard ? sum / heard : 0;
        quiet = quiet ? quiet + (mean - quiet) * 0.06 : mean;
        const floor = Math.min(0.8, quiet * 0.6);
        const height = (i) => {
          const at = (k) => (k < 0 || k >= levels.length ? 0 : levels[k]);
          const v = at(i) * 0.5 + (at(i - 1) + at(i + 1)) * 0.25;
          return clamp((v - floor) / (1 - floor), 0, 1) ** 1.35 * lift;
        };
        const radius = (age) => 1 - (1 - LABEL - 0.03) * (age / turns);

        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineJoin = 'round';

        /* Meia volta de sulco: apaga o que está atrás do relevo e risca a crista. */
        const half = (turn, front) => {
          const first = Math.round((turn + (front ? 0 : 0.5)) * steps);
          const count = steps / 2;
          const age = turn / turns;
          const px = [], py = [], by = [];
          for (let k = 0; k <= count; k++) {
            const i = first + k;
            const a = i / steps;
            const r = radius(a);
            const angle = a * TAU;
            px.push(cx + Math.cos(angle) * r * rx);
            const base = cy + Math.sin(angle) * r * ry;
            by.push(base);
            py.push(base - height(i) * (1 - age * 0.55));
          }
          const crest = () => {
            ctx.moveTo(px[0], py[0]);
            for (let k = 1; k < count; k++) ctx.quadraticCurveTo(px[k], py[k], (px[k] + px[k + 1]) / 2, (py[k] + py[k + 1]) / 2);
            ctx.lineTo(px[count], py[count]);
          };
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = 1;
          ctx.beginPath(); crest();
          for (let k = count; k >= 0; k--) ctx.lineTo(px[k], by[k] + 1);
          ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = (0.95 - age * 0.72) * (live ? 1 : 0.6);
          ctx.lineWidth = small ? 0.8 : clamp(ry / 260, 1, 1.6);
          ctx.beginPath(); crest(); ctx.stroke();
        };

        for (let t = 0; t < turns; t++) half(t, false);

        // Selo no centro, com uma marca que mostra o giro.
        const lx = rx * LABEL * 0.86, ly = ry * LABEL * 0.86;
        const turn = groove.angle;
        ctx.globalAlpha = live ? 0.9 : 0.5;
        ctx.lineWidth = small ? 0.8 : 1;
        ctx.beginPath(); ctx.ellipse(cx, cy, lx, ly, 0, 0, TAU); ctx.stroke();
        if (!small) {
          ctx.beginPath(); ctx.ellipse(cx, cy, lx * 0.08, ly * 0.08, 0, 0, TAU);
          ctx.fillStyle = color; ctx.fill();
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(turn) * lx * 0.45, cy + Math.sin(turn) * ly * 0.45);
          ctx.lineTo(cx + Math.cos(turn) * lx * 0.86, cy + Math.sin(turn) * ly * 0.86);
          ctx.stroke();
        }

        for (let t = turns - 1; t >= 0; t--) half(t, true);

        if (!small) {
          // Braço: vem de trás, da direita, e a agulha acompanha a altura do sulco.
          const nx = cx + rx, ny = cy - height(0);
          ctx.globalAlpha = live ? 0.8 : 0.45;
          ctx.lineWidth = clamp(ry / 200, 1, 2);
          ctx.beginPath();
          ctx.moveTo(Math.min(w - 2, cx + rx * 1.06), cy - ry * 1.2);
          ctx.lineTo(nx + 2, ny - ry * 0.12);
          ctx.lineTo(nx, ny);
          ctx.stroke();
        }
        ctx.restore();
      },
    };
  }

  window.Visualizers = { sand: createSand, disc: createDisc };
})();
