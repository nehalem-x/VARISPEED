/* ═════════════════════════════════════════════════════════
   VARISPEED — linhas em volta dos três pontos
   Nos trechos sem voz, uma fita de fios finos gira em volta dos pontos da letra.
   O ritmo sai do áudio decodificado, e não do som que está tocando: cada instante
   da música tem sempre o mesmo desenho, na tela e no vídeo, e a aceleração da
   batida pode ser suave sem chegar atrasada.
   Sem DOM: createTrack e as contas rodam nos testes; draw recebe um canvas 2D.
   ═════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LyricsOrbit = factory();
})(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const TURN = Math.PI * 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sway = (p) => { const x = clamp(p, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };

  /* ── ritmo ──
     Sessenta leituras por segundo de música. Os valores vão de 0 a 1; phase é o
     ângulo somado desde o começo, em radianos. */
  const HOP = 60;
  const AHEAD = 0.07;           // a subida suave atrasa a batida; a leitura adianta o mesmo tanto
  const SPEED = { idle: 0.42, level: 0.6, push: 4 };
  function createTrack({ length, sampleRate, channels }) {
    const total = Math.max(1, Math.ceil(length / sampleRate * HOP));
    const phase = new Float64Array(total);
    const [push, low, mid, high] = Array.from({ length: 4 }, () => new Float32Array(total));
    const sources = channels.slice(0, 3); // no 5.1 o terceiro é o centro
    const skip = Math.max(1, Math.round(sampleRate / 11025));
    const pole = (hz) => 1 - Math.exp(-TURN * hz * skip / sampleRate);
    const [bass, floor, ceiling] = [pole(140), pole(300), pole(2000)];
    const ease = (seconds) => 1 - Math.exp(-1 / (HOP * seconds));
    const rise = ease(0.035), settle = ease(0.14), fall = 1 - ease(0.24);
    let b1 = 0, b2 = 0, f1 = 0, c1 = 0;
    const peaks = [0.004, 0.004, 0.004];
    const past = [];            // graves e médios dos últimos 80 ms
    let hit = 0, s1 = 0, s2 = 0, turn = 0;
    const soft = [0, 0, 0];
    let ready = 0;

    function read(n) {
      const from = Math.floor(n / HOP * sampleRate), to = Math.min(length, Math.floor((n + 1) / HOP * sampleRate));
      let eb = 0, em = 0, eh = 0, count = 0;
      for (let i = from; i < to; i += skip) {
        let x = 0;
        for (const data of sources) x += data[i];
        x /= sources.length;
        b1 += (x - b1) * bass;
        b2 += (b1 - b2) * bass;
        f1 += (x - f1) * floor;
        c1 += (x - c1) * ceiling;
        eb += b2 * b2;
        em += (c1 - f1) ** 2;
        eh += (x - c1) ** 2;
        count++;
      }
      // Gravação baixa também move o desenho: cada faixa se mede pelo próprio pico.
      const now = [eb, em, eh].map((sum, i) => {
        const v = Math.sqrt(sum / (count || 1));
        peaks[i] = Math.max(v, 0.004, peaks[i] * 0.9988);
        return v < 0.0005 ? 0 : v / peaks[i];
      });
      const jump = (i, weight) => (past.length ? now[i] - Math.min(...past.map((old) => old[i])) : 0) * weight;
      const strike = clamp((Math.max(jump(0, 1), jump(1, 0.7)) - 0.22) * 1.6, 0, 1);
      past.push(now);
      if (past.length > 5) past.shift();
      hit = Math.max(strike, hit * fall);
      s1 += (hit - s1) * rise;
      s2 += (s1 - s2) * rise;
      if (s2 < 1e-4) s2 = 0;
      for (let i = 0; i < 3; i++) soft[i] += (now[i] - soft[i]) * settle;
      const level = (soft[0] + soft[1] + soft[2]) / 3;
      turn += (SPEED.idle + SPEED.level * level + SPEED.push * s2) / HOP;
      phase[n] = turn;
      push[n] = s2;
      [low[n], mid[n], high[n]] = soft;
    }
    return {
      get done() { return ready >= total; },
      // Lê mais um pedaço da música; a tela faz isso aos poucos, um por quadro.
      work(seconds) { for (const to = Math.min(total, ready + Math.ceil(seconds * HOP)); ready < to; ready++) read(ready); },
      // Antes de a leitura chegar no instante pedido, devolve null.
      at(time) {
        const x = clamp((time + AHEAD) * HOP, 0, total - 1);
        const i = Math.floor(x), j = Math.min(total - 1, i + 1), k = x - i;
        if (j >= ready) return null;
        const mix = (list) => list[i] + (list[j] - list[i]) * k;
        return { phase: mix(phase), push: mix(push), low: mix(low), mid: mix(mid), high: mix(high) };
      },
    };
  }

  /* O tempo do áudio chega em passos desiguais. Este relógio anda por conta própria e
     corrige a diferença aos poucos; só um salto na música faz ele saltar. */
  function createClock() {
    let shown = null, last = 0, speed = 0, before = 0;
    return (heard, now, rate, playing) => {
      const dt = clamp(now - last, 0, 0.1);
      last = now;
      // O som nunca volta sozinho: se voltou, alguém buscou outra posição.
      const back = heard < before - 0.01;
      before = heard;
      if (shown === null || back || Math.abs(heard - shown) > 0.35 * Math.max(1, rate)) {
        speed = playing ? rate : 0;
        shown = heard;
        return shown;
      }
      speed += ((playing ? rate : 0) - speed) * Math.min(1, dt / 0.12);
      // Adiantado, espera o som alcançar: a fita não gira ao contrário.
      shown += Math.max(0, speed * dt + (heard - shown - speed * dt) * Math.min(1, dt * 5));
      return shown;
    };
  }

  // age e left em segundos de relógio: entra sem pressa e some antes dos pontos.
  const presence = (age, left) => sway(age / 1.5) * sway((left - 0.6) / 0.8);

  /* O que a tela mostra a cada quadro. Tocando, segue a leitura da música. Buscar uma
     posição, repetir um trecho ou mudar a velocidade trocaria o desenho de uma vez: aqui
     o giro continua de onde estava, o resto se mistura e o brilho muda aos poucos. */
  const BLEND = 0.45;           // segundos para chegar ao som do lugar novo
  const FADE = 3;               // quanto o brilho pode mudar por segundo
  const PARTS = ['push', 'low', 'mid', 'high'];
  function createView() {
    const clock = createClock();
    let last = null, before = null, shown = null, old = null, since = 0, shift = 0, show = 0;
    return (now, { heard, rate, playing, offset, row }, read) => {
      const dt = last === null ? 0 : clamp(now - last, 0, 0.1);
      last = now;
      const time = clock(heard, now, rate, playing);
      const sound = read(time);
      const jumped = before === null || time < before || Math.abs(time - before) > 0.3 * Math.max(1, rate);
      before = time;
      if (sound) {
        if (jumped || !shown || shown.lost) {
          old = shown;
          since = now;
          shift = shown ? shown.phase - sound.phase : 0;
        }
        const k = old ? sway((now - since) / BLEND) : 1;
        const next = { phase: sound.phase + shift };
        for (const key of PARTS) next[key] = old ? old[key] + (sound[key] - old[key]) * k : sound[key];
        shown = next;
      } else if (shown) shown = { ...shown, phase: shown.phase + SPEED.idle * dt, lost: true };
      const at = time + offset;
      const goal = sound ? presence((at - row.t) / rate, (row.end - at) / rate) : 0;
      show += clamp(goal - show, -FADE * dt, FADE * dt);
      return { sound: shown, show };
    };
  }

  /* ── desenho ──
     As medidas são em "em" da letra, com os pontos no centro. */
  const THREADS = 13;
  const STEPS = 112;
  const WIDE = 1.5, TALL = 0.86;
  const REACH = { x: 2.4, y: 1.6 };
  function point(i, t, { phase, push, low, mid, high }) {
    const q = i / (THREADS - 1) - 0.5;
    // Os fios se afastam e se cruzam; as dobras giram junto com a fita.
    const twist = q * ((0.24 + 0.2 * low + 0.14 * push) * Math.sin(2 * t - phase * 1.3 + q * 1.6)
      + (0.08 + 0.15 * mid) * Math.sin(3 * t - phase * 0.8 - q * 2 + 1));
    const r = 1 + twist + 0.016 * high * Math.sin(9 * t - phase * 2.2 + q * 5) + 0.028 * Math.sin(t - phase * 0.6) + 0.09 * push;
    return [WIDE * r * Math.cos(t), (TALL + WIDE * (r - 1) * 0.8) * Math.sin(t)];
  }
  // Brilho ao longo do anel: a luz corre na frente e deixa um rastro comprido.
  const LIGHT = [[0, 1], [0.05, 0.6], [0.12, 0.16], [0.28, 0], [0.55, 0.1], [0.8, 0.46], [0.94, 0.86], [1, 1]];
  function draw(c, x, y, size, sound, show) {
    if (!sound || show <= 0.002) return;
    const grow = size * (0.74 + 0.26 * show);
    c.save();
    c.lineJoin = 'round';
    c.lineWidth = Math.max(0.75, size * (0.0105 + 0.006 * sound.push));
    for (let i = 0; i < THREADS; i++) {
      const q = Math.abs(i / (THREADS - 1) - 0.5) * 2;
      const head = sound.phase + (i / (THREADS - 1) - 0.5) * 0.9;
      const top = show * (0.8 + 0.2 * sound.push) * (1 - 0.5 * q);
      const base = top * (0.15 + 0.2 * sound.push);
      if (c.createConicGradient) {
        const ring = c.createConicGradient(Math.atan2(TALL * Math.sin(head), WIDE * Math.cos(head)), x, y);
        for (const [at, v] of LIGHT) ring.addColorStop(at, `rgb(255 255 255 / ${(base + (top - base) * v).toFixed(4)})`);
        c.strokeStyle = ring;
      } else c.strokeStyle = `rgb(255 255 255 / ${(top * 0.45).toFixed(4)})`;
      c.beginPath();
      for (let j = 0; j < STEPS; j++) {
        const [dx, dy] = point(i, j / STEPS * TURN, sound);
        if (j) c.lineTo(x + dx * grow, y + dy * grow); else c.moveTo(x + dx * grow, y + dy * grow);
      }
      c.closePath();
      c.stroke();
    }
    c.restore();
  }

  return { createTrack, createClock, createView, presence, point, draw, THREADS, REACH };
});
