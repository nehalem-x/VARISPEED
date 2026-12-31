/* ═════════════════════════════════════════════════════════
   VARISPEED: areia, disco em relevo, cordilheira, ferrofluido,
   lago e revoada
   Seis apresentações do mesmo sinal que o osciloscópio lê.
   Recebem o quadro pronto (core.js calcula tom, sulco, faixas
   e batidas) e só desenham; scope-view.js cuida do tamanho e
   das cores.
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

  /* ── apoio dos desenhos com movimento próprio ────────── */
  const SILENCE = { bands: new Float32Array(48), low: 0, mid: 0, high: 0, level: 0, beats: 0, hit: 0 };
  /* Tempo entre quadros, em sexagésimos de segundo, e batidas novas desde o
     último. A janela separada pula quadros; por isso a batida é um contador. */
  function createPulse() {
    let last = null, beats = null;
    return (frame) => {
      const ts = frame.ts || 0;
      const sound = frame.sound || SILENCE;
      // Na parada de fita o desenho desacelera junto com a música.
      const dt = (last === null ? 1 : clamp((ts - last) / 16.7, 0.2, 3)) * (sound.pace ?? 1);
      last = ts;
      const beat = beats !== null && sound.beats !== beats ? sound.hit : 0;
      beats = sound.beats;
      return { dt, sound, beat };
    };
  }
  /* Valor da lista numa posição de 0 a 1, com transição entre vizinhos. */
  function sampleAt(list, at) {
    const x = clamp(at, 0, 1) * (list.length - 1);
    const i = Math.floor(x);
    return list[i] + ((list[i + 1] ?? list[i]) - list[i]) * (x - i);
  }
  const ease = (t) => t * t * (3 - 2 * t);
  /* Sorteio que se repete: o mesmo número dá sempre o mesmo valor, de 0 a 1. */
  const pick = (n) => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };

  /* Desenho aberto com a música já pausada: em vez do repouso, mostra como estaria
     se tivesse acompanhado o último som. Os quadros correm sem tela, uma vez só. */
  const nothing = () => {};
  const BLANK = new Proxy({}, { get: () => nothing, set: () => true });
  const settled = (create) => () => {
    const shape = create();
    let started = false;
    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        if (!started && fresh && frame.state !== 'live' && frame.sound) {
          for (let i = 0; i < 70; i++) {
            const sound = { ...frame.sound, beats: Math.floor(i / 18), hit: 0.5, pace: 1 };
            shape.draw(BLANK, w, h, { state: 'live', ts: i * 33, sound }, color, opts, false);
          }
          started = true;
        }
        if (frame.state === 'live') started = true;
        shape.draw(ctx, w, h, frame, color, opts, fresh);
      },
    };
  };

  /* ── cordilheira ───────────────────────────────────────
     Cada linha é o som de um instante, com o grave no meio e o agudo nas pontas.
     As linhas se afastam até o horizonte, e a da frente esconde as de trás. */
  function createRidge() {
    const ROWS = 40, HALF = 34, POINTS = HALF * 2 + 1, EVERY = 4.6;
    const pulse = createPulse();
    const rows = []; // da mais nova para a mais antiga
    let age = 0, count = 0;

    function crest(sound) {
      const row = new Float32Array(POINTS);
      const seed = count * 3.7;
      for (let k = 0; k < POINTS; k++) {
        const side = (k - HALF) / HALF, far = Math.abs(side);
        // Um pouco de acaso por linha, para um lado não ser o espelho do outro.
        const x = k * 0.62 + seed, i = Math.floor(x);
        const rough = pick(i) + (pick(i + 1) - pick(i)) * ease(x - i);
        row[k] = sampleAt(sound.bands, far ** 0.85 * 0.92) * (0.45 + 0.9 * rough) * (1 - far ** 3 * 0.8);
      }
      return row;
    }

    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        const live = frame.state === 'live';
        if (!live && !fresh) return;
        const small = h < 90;
        if (live) {
          const { dt, sound } = pulse(frame);
          age += dt / (small ? EVERY * 2 : EVERY); // no cabeçalho são menos linhas, mais espaçadas
          while (age >= 1 || !rows.length) {
            age = Math.max(0, age - 1);
            count++;
            rows.unshift(crest(sound));
          }
          rows.length = Math.min(rows.length, ROWS + 1);
          // A linha da frente ainda está sendo gravada.
          const now = crest(sound);
          for (let k = 0; k < POINTS; k++) rows[0][k] = Math.max(rows[0][k] * 0.9 ** dt, now[k]);
        }
        const shown = small ? 9 : ROWS;
        const horizon = h * (small ? 0.42 : 0.3), floor = h * (small ? 0.96 : 0.93);
        const tall = (small ? h * 0.5 : Math.min(h * 0.42, w * 0.4)) * (opts.gain || 1);
        const depth = 3.2, end = 1 / (1 + depth);
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = color;
        const px = new Float32Array(POINTS), py = new Float32Array(POINTS);
        for (let i = shown - 1; i >= 0; i--) {
          const z = (i + age) / shown;
          const near = 1 / (1 + z * depth);
          const base = horizon + (floor - horizon) * ((near - end) / (1 - end));
          const row = rows[i];
          const half = w * 0.78 * near;
          const grow = i === 0 ? ease(age) : 1; // nasce do chão, sem aparecer de repente
          for (let k = 0; k < POINTS; k++) {
            px[k] = w / 2 + ((k - HALF) / HALF) * half;
            py[k] = base - (row ? row[k] : 0) * tall * near * grow;
          }
          const trace = () => {
            // O chão segue até a borda da tela, para as linhas não terminarem no vazio.
            ctx.moveTo(Math.min(-2, px[0]), base);
            ctx.lineTo(px[0], py[0]);
            for (let k = 1; k < POINTS - 1; k++) ctx.quadraticCurveTo(px[k], py[k], (px[k] + px[k + 1]) / 2, (py[k] + py[k + 1]) / 2);
            ctx.lineTo(px[POINTS - 1], py[POINTS - 1]);
            ctx.lineTo(Math.max(w + 2, px[POINTS - 1]), base);
          };
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = 1;
          ctx.beginPath(); trace();
          ctx.lineTo(px[POINTS - 1], base + 1); ctx.lineTo(px[0], base + 1);
          ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = clamp((1 - z) ** 1.25, 0, 1) * (i === 0 ? 0.35 + 0.6 * grow : 0.95) * (live ? 1 : 0.65);
          ctx.lineWidth = small ? 0.8 : clamp((h / 620) * (0.5 + near), 0.8, 2.2);
          ctx.beginPath(); trace(); ctx.stroke();
        }
        ctx.restore();
      },
    };
  }

  /* ── ferrofluido ───────────────────────────────────────
     Uma gota de líquido magnético. Três ímãs andam em volta dela, um para o
     grave, um para o médio e um para o agudo, e puxam os espinhos do seu lado.
     Cada espinho é uma mola: passa do ponto e volta. */
  function createFluid() {
    const MAX = 420;
    const pulse = createPulse();
    const long = new Float32Array(MAX).fill(0.05), speed = new Float32Array(MAX);
    const order = new Uint16Array(MAX).map((_, i) => i);
    const sx = new Float32Array(MAX), sy = new Float32Array(MAX), sz = new Float32Array(MAX);
    let turn = 0.4, drift = 0, body = 0;

    const magnet = (k) => {
      const a = drift * (0.7 + k * 0.31) + k * 2.1, b = Math.sin(drift * (0.43 + k * 0.17) + k * 1.3) * 0.95;
      return [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)];
    };

    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        const live = frame.state === 'live';
        if (!live && !fresh) return;
        const small = h < 90;
        const count = small ? 110 : MAX;
        const golden = Math.PI * (3 - Math.sqrt(5));
        const at = (i) => {
          const y = 1 - (2 * (i + 0.5)) / count, r = Math.sqrt(1 - y * y);
          return [Math.cos(i * golden) * r, y, Math.sin(i * golden) * r];
        };
        if (live) {
          const { dt, sound, beat } = pulse(frame);
          turn += dt * (0.0018 + sound.level * 0.007);
          drift += dt * (0.004 + sound.level * 0.014);
          body += ((sound.low * 0.13) - body) * Math.min(1, 0.25 * dt);
          const pulls = [magnet(0), magnet(1), magnet(2)];
          const force = [sound.low * 1.9, sound.mid * 1.8, sound.high * 2.1];
          const steps = dt > 1.6 ? 2 : 1, t = dt / steps;
          for (let i = 0; i < count; i++) {
            const p = at(i);
            let want = 0.1 + 0.16 * sampleAt(sound.bands, i / count), kick = 0;
            for (let k = 0; k < 3; k++) {
              const near = Math.max(0, p[0] * pulls[k][0] + p[1] * pulls[k][1] + p[2] * pulls[k][2]);
              const focus = near ** (k === 0 ? 4 : 7);
              want += focus * force[k];
              if (k === 0) kick = focus;
            }
            speed[i] += beat * (0.035 + kick * 0.2);
            for (let s = 0; s < steps; s++) {
              speed[i] = (speed[i] + (want - long[i]) * 0.11 * t) * 0.8 ** t;
              long[i] = clamp(long[i] + speed[i] * t, 0.02, 1.5);
            }
          }
        }

        const R = Math.min(h * (small ? 0.32 : 0.23), w * 0.24) * (1 + body);
        const reach = R * 0.92 * (opts.gain || 1);
        const cx = w / 2, cy = h * (small ? 0.5 : 0.49);
        const cos = Math.cos(turn), sin = Math.sin(turn), tilt = 0.36, tc = Math.cos(tilt), ts = Math.sin(tilt);
        for (let i = 0; i < count; i++) {
          const [x, y, z] = at(i);
          const rx = x * cos + z * sin, rz = z * cos - x * sin;
          sx[i] = rx; sy[i] = y * tc - rz * ts; sz[i] = rz * tc + y * ts;
        }
        const list = order.subarray(0, count).sort((a, b) => sz[a] - sz[b] || a - b);
        const wide = R * (small ? 0.26 : 0.142);
        const alive = live ? 1 : 0.7;

        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.fillStyle = color;
        let core = false;
        const coreDisc = () => {
          core = true;
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = 1;
          ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
        };
        for (const i of list) {
          // Depois dos espinhos de trás vem a gota, que cobre a raiz deles.
          if (!core && sz[i] > -0.12) coreDisc();
          const x = sx[i], y = sy[i], z = sz[i];
          const zoom = 1 + z * 0.16;
          const len = long[i] * reach;
          // Atrás da gota e curto demais para aparecer na volta dela.
          if (z < -0.12 && Math.hypot(x, y) * (R + len) * zoom + wide < R) continue;
          const bx = cx + x * R * 0.97 * zoom, by = cy - y * R * 0.97 * zoom;
          const tx = cx + x * (R + len) * zoom, ty = cy - y * (R + len) * zoom;
          const side = Math.hypot(x, y) || 1;
          const nx = y / side, ny = x / side; // perpendicular ao espinho, na tela
          const b = wide * zoom * (0.75 + 0.25 * Math.max(0, z));
          // Visto de frente, o espinho vira um cone baixo: a base ganha altura.
          const squash = b * Math.max(0, z) * 0.75;
          const ox = bx - (x / side) * squash, oy = by + (y / side) * squash;
          const mx = (bx + tx) / 2, my = (by + ty) / 2;
          const half = (dir) => {
            ctx.moveTo(tx, ty);
            ctx.quadraticCurveTo(mx + nx * b * 0.3 * dir - (tx - bx) * 0.12, my + ny * b * 0.3 * dir - (ty - by) * 0.12, bx + nx * b * dir, by + ny * b * dir);
            // A base é redonda: metade do contorno para cada lado.
            ctx.quadraticCurveTo(ox + nx * b * 0.8 * dir, oy + ny * b * 0.8 * dir, ox, oy);
            ctx.closePath();
          };
          ctx.globalCompositeOperation = 'destination-out';
          ctx.globalAlpha = 1;
          ctx.beginPath(); half(1); half(-1); ctx.fill();
          ctx.globalCompositeOperation = 'source-over';
          // A luz vem do alto, à esquerda: um lado brilha e o outro quase some.
          const depth = clamp(0.55 + z * 0.55, 0.12, 1);
          const lit = clamp(-x * 0.45 + y * 0.62 + z * 0.4, 0, 1);
          const facing = -nx * 0.6 - ny * 0.8; // > 0: a face +1 olha para a luz
          const bright = clamp(0.34 + 0.95 * lit, 0, 1) * depth * alive;
          const dull = (0.07 + 0.16 * lit) * depth * alive;
          ctx.globalAlpha = facing > 0 ? bright : dull;
          ctx.beginPath(); half(1); ctx.fill();
          ctx.globalAlpha = facing > 0 ? dull : bright;
          ctx.beginPath(); half(-1); ctx.fill();
        }
        ctx.restore();
      },
    };
  }

  /* ── lago ──────────────────────────────────────────────
     Superfície de água vista de cima, em pontos que crescem na crista da onda. O
     tom da música vibra o centro, cada batida é uma pedra e o agudo, garoa. */
  function createLake() {
    const pulse = createPulse();
    const LIMIT = 11500; // pontos na tela com densidade 1
    let cols = 0, lines = 0, now = null, old = null, next = null;
    let swing = 0, tone = 0.3, stones = 0, drizzle = 0, clock = 0;

    function fit(w, h, density) {
      const cell = Math.max(h < 90 ? 3.6 : 7, Math.sqrt((w * h) / LIMIT)) / Math.sqrt(clamp(density || 1, 0.5, 2));
      const c = Math.max(3, Math.ceil(w / cell) + 2), l = Math.max(3, Math.ceil(h / cell) + 2);
      if (c === cols && l === lines) return cell;
      // A água de antes continua na nova medida, inclusive com a música pausada.
      const keep = (from) => {
        const out = new Float32Array(c * l);
        if (!from) return out;
        for (let y = 0; y < l; y++) {
          for (let x = 0; x < c; x++) {
            out[y * c + x] = from[Math.floor((y / l) * lines) * cols + Math.floor((x / c) * cols)];
          }
        }
        return out;
      };
      now = keep(now); old = keep(old); next = new Float32Array(c * l);
      cols = c; lines = l;
      return cell;
    }

    /* A pedra afunda o meio e levanta a volta na mesma medida. Sem esse
       equilíbrio, a superfície inteira subiria aos poucos. */
    function drop(fx, fy, size, force) {
      const x0 = fx * cols, y0 = fy * lines, r = Math.max(1.6, size);
      for (let y = Math.max(1, Math.floor(y0 - r)); y <= Math.min(lines - 2, y0 + r); y++) {
        for (let x = Math.max(1, Math.floor(x0 - r)); x <= Math.min(cols - 2, x0 + r); x++) {
          const d = Math.hypot(x - x0, y - y0) / r;
          if (d < 1) now[y * cols + x] -= force * (1 - d * d) * (1 - 3 * d * d);
        }
      }
    }

    function flow() {
      for (let y = 1; y < lines - 1; y++) {
        const edgeY = Math.min(y, lines - 1 - y);
        for (let x = 1; x < cols - 1; x++) {
          const i = y * cols + x;
          const around = now[i - 1] + now[i + 1] + now[i - cols] + now[i + cols];
          const diagonal = now[i - cols - 1] + now[i - cols + 1] + now[i + cols - 1] + now[i + cols + 1];
          const pull = around * 0.2 + diagonal * 0.05 - now[i];
          // O segundo termo devolve a água ao nível: sobra o anel, não a mancha.
          // Perto da margem a onda se perde, em vez de bater e voltar.
          const edge = Math.min(edgeY, x, cols - 1 - x);
          next[i] = (2 * now[i] - old[i] + pull * 0.42 - now[i] * 0.012) * (edge < 6 ? 0.9 + edge * 0.0145 : 0.987);
        }
      }
      const spare = old; old = now; now = next; next = spare;
    }

    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        const live = frame.state === 'live';
        if (!live && !fresh) return;
        const cell = fit(w, h, opts.vectorDensity);
        const small = h < 90;
        const scale = small ? 0.5 : 1;
        if (live) {
          const { dt, sound, beat } = pulse(frame);
          if (beat > 0) {
            stones++;
            const a = stones * 2.4, far = 0.1 + 0.26 * pick(stones);
            drop(0.5 + Math.cos(a) * far, 0.5 + Math.sin(a) * far, (3.5 + beat * 3) * scale, 1 + beat * 1.6);
          }
          drizzle += sound.high * dt * 0.22;
          while (drizzle >= 1) { drizzle--; drop(Math.random(), Math.random(), 2.2, 0.8); }
          // Som mais agudo faz anéis mais juntos.
          let best = 0, where = 0;
          for (let i = 6; i < sound.bands.length; i++) if (sound.bands[i] > best) { best = sound.bands[i]; where = i; }
          if (best > 0.1) tone += (where / sound.bands.length - tone) * Math.min(1, 0.08 * dt);
          clock += dt * 1.5;
          while (clock >= 1) {
            clock--;
            swing += 0.24 + tone * 0.42;
            const mid = Math.floor(lines / 2) * cols + Math.floor(cols / 2);
            const push = Math.sin(swing) * Math.min(1, sound.mid * 1.5 + sound.low * 0.6);
            for (const i of [mid, mid - 1, mid + 1, mid - cols, mid + cols]) now[i] += push * 0.5;
            flow();
          }
        }
        const gain = (opts.gain || 1) * 1.25;
        const size = clamp((opts.vectorSize || 1.15) / 1.15, 0.6, 1.6);
        const left = (w - (cols - 1) * cell) / 2, top = (h - (lines - 1) * cell) / 2;
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.fillStyle = color;
        // Três tons: o vale quase some e a crista brilha.
        const shades = [[-9, 0.02, 0.2], [0.02, 0.3, 0.55], [0.3, 99, 0.95]];
        for (const [from, to, alpha] of shades) {
          ctx.globalAlpha = alpha * (live ? 1 : 0.7);
          ctx.beginPath();
          for (let y = 0; y < lines; y++) {
            for (let x = 0; x < cols; x++) {
              // Entre um passo da água e o seguinte: sem isso os anéis andam aos trancos.
              const j = y * cols + x, v = (old[j] + (now[j] - old[j]) * clock) * gain;
              if (v < from || v >= to) continue;
              const r = cell * clamp(0.11 + v * 0.42, 0.045, 0.47) * size;
              const px = left + x * cell, py = top + y * cell;
              if (r < 0.9) ctx.rect(px - r, py - r, r * 2, r * 2);
              else { ctx.moveTo(px + r, py); ctx.arc(px, py, r, 0, TAU); }
            }
          }
          ctx.fill();
        }
        ctx.restore();
      },
    };
  }

  /* ── revoada ───────────────────────────────────────────
     Um bando ao entardecer. O bando é um corpo comprido que segue um caminho no
     ar, se torce e se dobra; cada pássaro persegue o seu lugar nele, com atraso.
     O som alto abre o corpo, e cada batida corre da cabeça à cauda como um susto. */
  function createFlock() {
    const MAX = 7200, SPAN = 2.3;
    const pulse = createPulse();
    // Medidas em alturas de tela, com o zero no centro.
    const xs = new Float32Array(MAX), ys = new Float32Array(MAX), zs = new Float32Array(MAX);
    const us = new Float32Array(MAX), vs = new Float32Array(MAX);
    // Lugar no corpo: distância da cabeça, volta em torno do eixo e afastamento.
    const along = new Float32Array(MAX), round = new Float32Array(MAX), out = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) {
      along[i] = pick(i) * 0.55 + pick(i + 0.31) * 0.45;
      round[i] = pick(i + 0.5) * TAU;
      out[i] = 0.3 + 0.75 * Math.sqrt(pick(i + 0.73)) + (pick(i * 7 + 0.1) > 0.97 ? 0.5 : 0);
    }
    let path = 2, open = 0, girth = 1, placed = false;
    let waves = [];

    const spot = [0, 0, 0];
    function place(i, at, reach) {
      const l = along[i], t = at - l * SPAN;
      const spineX = (Math.sin(t) * 0.7 + Math.sin(t * 0.37 + 1) * 0.3) * reach * 0.62;
      const spineY = Math.sin(t * 1.31 + 0.6) * 0.16 + Math.sin(t * 0.53) * 0.07;
      const spineZ = Math.sin(t * 0.8 + 2) * 0.6;
      // Bojos e estreitos passeiam pelo corpo; as pontas se fecham.
      let wide = Math.sin(Math.PI * clamp(l, 0.02, 0.98)) ** 0.7 * (0.62 + 0.38 * Math.sin(l * 6 - at * 2.1)) * (0.12 + open * 0.15) * girth;
      for (const wave of waves) wide *= 1 + wave.force * Math.exp(-(((l - wave.at) / 0.11) ** 2));
      const a = round[i] + l * 3 + at * 0.8;
      // Achatado, o corpo vira um lençol: visto de lado, uma faixa escura.
      const flat = 0.35 + 0.65 * Math.abs(Math.sin(at * 0.45 + l * 2.2));
      spot[0] = spineX + Math.cos(a) * out[i] * wide * 1.15;
      spot[1] = spineY + Math.sin(a) * out[i] * wide * flat;
      spot[2] = spineZ + Math.sin(a) * out[i] * wide * 1.6 + (pick(i + 0.6) - 0.5) * 0.7;
      return spot;
    }

    function fly(count, reach, dt, sound) {
      waves = waves.filter((wave) => (wave.at += dt * 0.021) < 1.25);
      open += (Math.min(1, sound.level * 1.8) - open) * Math.min(1, 0.05 * dt);
      const steps = dt > 1.6 ? 2 : 1, t = dt / steps;
      const flutter = 0.0004 + sound.high * 0.0016;
      for (let i = 0; i < count; i++) {
        const goal = place(i, path, reach);
        const pull = 0.007 + 0.012 * pick(i + 0.9); // uns reagem antes, outros depois
        for (let k = 0; k < steps; k++) {
          us[i] = (us[i] + (goal[0] - xs[i]) * pull * t + (Math.random() - 0.5) * flutter) * 0.89 ** t;
          vs[i] = (vs[i] + (goal[1] - ys[i]) * pull * t + (Math.random() - 0.5) * flutter) * 0.89 ** t;
          xs[i] += us[i] * t; ys[i] += vs[i] * t;
        }
        zs[i] += (goal[2] - zs[i]) * Math.min(1, 0.08 * dt);
      }
    }

    return {
      draw(ctx, w, h, frame, color, opts, fresh) {
        const live = frame.state === 'live';
        if (!live && !fresh) return;
        const small = h < 90;
        // Numa tela em pé, o bando inteiro encolhe para caber na largura.
        const unit = Math.min(h, w * 0.95);
        const reach = Math.min(small ? 1.6 : 1, w / unit / 2);
        const count = Math.round(clamp((w * h) / 280, small ? 110 : 700, MAX / 2) * clamp(opts.vectorDensity || 1, 0.5, 2));
        girth = 0.45 + 0.5 * (opts.gain || 1); // o ganho engorda o bando
        if (!placed) {
          placed = true;
          for (let i = 0; i < MAX; i++) {
            const [x, y, z] = place(i, path, reach);
            xs[i] = x; ys[i] = y; zs[i] = z;
            const next = place(i, path + 0.01, reach);
            us[i] = next[0] - x; vs[i] = next[1] - y;
          }
        }
        if (live) {
          const { dt, sound, beat } = pulse(frame);
          path += dt * (0.004 + sound.level * 0.016);
          if (beat > 0) waves.push({ at: -0.1, force: beat * 1.3 });
          fly(count, reach, dt, sound);
        }
        const size = clamp(Math.min(w, h) / 460, small ? 0.42 : 0.7, 1.8) * clamp((opts.vectorSize || 1.15) / 1.15, 0.6, 2);
        ctx.clearRect(0, 0, w, h);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Três distâncias: quem está perto é maior e mais claro.
        for (let layer = 0; layer < 3; layer++) {
          const near = 0.62 + layer * 0.3;
          ctx.globalAlpha = (0.42 + layer * 0.27) * (live ? 1 : 0.75);
          ctx.lineWidth = Math.max(0.6, size * near * 0.85);
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            if ((zs[i] < -0.2 ? 0 : zs[i] < 0.3 ? 1 : 2) !== layer) continue;
            const fast = Math.hypot(us[i], vs[i]) || 1e-6;
            const dx = us[i] / fast, dy = vs[i] / fast;
            const x = w / 2 + xs[i] * unit, y = h * 0.47 + ys[i] * unit;
            const s = size * near * 1.9;
            if (small) { ctx.moveTo(x - dx * s, y - dy * s); ctx.lineTo(x + dx * s, y + dy * s); continue; }
            // Duas asas em V, com a ponta na direção do voo. O bater vem da posição.
            const wing = 0.6 + 0.4 * Math.sin(i * 1.7 + (xs[i] + ys[i]) * 70);
            ctx.moveTo(x - dx * s - dy * s * wing, y - dy * s + dx * s * wing);
            ctx.lineTo(x + dx * s * 0.6, y + dy * s * 0.6);
            ctx.lineTo(x - dx * s + dy * s * wing, y - dy * s - dx * s * wing);
          }
          ctx.stroke();
        }
        ctx.restore();
      },
    };
  }

  window.Visualizers = {
    sand: createSand, disc: createDisc,
    ridge: settled(createRidge), fluid: settled(createFluid), lake: settled(createLake), flock: settled(createFlock),
  };
})();
