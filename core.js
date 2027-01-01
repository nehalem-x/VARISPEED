/* ═════════════════════════════════════════════════════════
   VARISPEED — core puro
   ─────────────────────────────────────────────────────────
   Lógica sem DOM, sem estado global e sem Settings: tudo que
   entra vem por parâmetro. É o que permite testar formatação,
   parsing, nome de saída e matemática de canvas fora do
   navegador, com `node --test`.

   REGRAS DESTE ARQUIVO
   - nenhuma referência a document, window.devicePixelRatio,
     state, cfg() ou localStorage;
   - nenhuma função pode ter efeito colateral;
   - comportamento idêntico ao de app.js — divergência aqui é
     bug, não melhoria. tests/legacy-snapshot.js guarda as
     implementações originais e a suíte compara as duas.
   ═════════════════════════════════════════════════════════ */
(function (root, factory) {
  'use strict';
  const api = factory();
  /* CommonJS para os testes; global para o navegador, no mesmo
     padrão dos outros módulos (Motion, Settings, ScopeView). */
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.VarispeedCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MINUS = '\u2212';   // U+2212 MINUS SIGN — sinal tipográfico da UI
  const TIMES = '\u00d7';   // U+00D7 MULTIPLICATION SIGN
  const DASH = '\u2014';    // U+2014 EM DASH — placeholder de tamanho ausente

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ── tempo ──────────────────────────────────────────────
     format: 'mmss' (padrão), 'sec' ou 'samples'
     sampleRate só é usado em 'samples'; 48000 é o fallback
     histórico para quando nenhuma mídia foi carregada.      */
  function fmtTime(s, opts) {
    const o = opts || {};
    let v = s;
    if (!isFinite(v) || v < 0) v = 0;
    if (o.format === 'sec') return `${v.toFixed(2)} s`;
    if (o.format === 'samples') {
      const sr = o.sampleRate || 48000;
      return String(Math.round(v * sr));
    }
    v = Number(v.toFixed(2)); // antes de separar, para 59,996 virar 1:00 e não 0:60
    const m = Math.floor(v / 60);
    const sec = v - m * 60;
    return `${m}:${sec.toFixed(2).padStart(5, '0')}`;
  }

  /* Memória de um áudio aberto: 4 bytes por amostra em cada canal. Passando de
     3 GB (cerca de duas horas em estéreo), o app pergunta antes de abrir. */
  const LONG_AUDIO_BYTES = 3 * 1024 ** 3;
  const pcmBytes = (seconds, rate = 48000, channels = 2) => Math.max(0, Number(seconds) || 0) * rate * channels * 4;

  /* O contrário de fmtTime: lê o tempo digitado. Aceita 1:23.45, 83,45, 83.45 s e, no
     formato de amostras, o número da amostra. Devolve null quando não entende. */
  function parseTime(text, opts) {
    const o = opts || {};
    const raw = String(text).trim().toLowerCase().replace(/\s*s$/, '').replace(',', '.');
    if (!/^(\d+:){0,2}\d+(\.\d*)?$/.test(raw)) return null;
    const parts = raw.split(':').map(Number);
    if (parts.length === 1 && o.format === 'samples') return parts[0] / (o.sampleRate || 48000);
    return parts.reduce((total, part) => total * 60 + part, 0);
  }

  /* Relógio de mídia remota: independente da preferência de
     régua/timeline, sempre h:mm:ss ou m:ss. Nunca retorna
     vazio — a linkbar decide antes se há duração conhecida. */
  function fmtClock(sec) {
    /* DIVERGÊNCIA DELIBERADA do app.js: o original não filtra
       Infinity e produzia "Infinity:NaN:NaN". Nenhum valor
       finito muda de resultado, então isto é endurecimento
       puro (o campo é alimentado por JSON do yt-dlp, que não
       representa Infinity — o caso era latente, não visível). */
    const raw = Number(sec);
    const n = Math.max(0, Math.round(Number.isFinite(raw) ? raw : 0));
    const h = Math.floor(n / 3600);
    const m = Math.floor((n % 3600) / 60);
    const s = n % 60;
    const pad = (x) => String(x).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  /* ── velocidade ─────────────────────────────────────────
     O estado interno do app é sempre porcentagem. Estas
     funções só traduzem para/da unidade exibida.
     unit: 'pct', 'mult' ou 'st'                            */
  function rateText(v, unit) {
    const r = v / 100;
    if (unit === 'mult') return r.toFixed(3);
    if (unit === 'st') {
      const st = 12 * Math.log2(r);
      return `${st >= 0 ? '+' : MINUS}${Math.abs(st).toFixed(2)}`;
    }
    return v.toFixed(1);
  }

  function rateSuffix(unit) {
    return { pct: '%', mult: TIMES, st: 'st' }[unit];
  }

  function rateUnitLabel(unit) {
    return { pct: 'porcentagem', mult: 'multiplicador', st: 'semitons' }[unit];
  }

  /* Aceita o minus tipográfico e vírgula decimal, porque o
     campo é editável e recebe texto colado da própria UI. */
  function parseRate(txt, unit) {
    const n = parseFloat(String(txt).replace(MINUS, '-').replace(',', '.'));
    if (isNaN(n)) return NaN;
    if (unit === 'mult') return n * 100;
    if (unit === 'st') return 100 * Math.pow(2, n / 12);
    return n;
  }

  /* Rótulo curto para presets e marcas do slider. Mais enxuto
     que rateText(): aqui o espaço é mínimo. */
  function presetLabel(v, unit) {
    if (unit === 'mult') return (v / 100).toFixed(2).replace(/0$/, '');
    if (unit === 'st') {
      const st = 12 * Math.log2(v / 100);
      return `${st > 0 ? '+' : st < 0 ? MINUS : ''}${Math.abs(st).toFixed(st % 1 ? 1 : 0)}`;
    }
    return String(+v.toFixed(1));
  }

  /* ── presets ────────────────────────────────────────────
     Entrada livre do usuário (campo de texto das
     Configurações): remove inválidos, fora de faixa e
     duplicatas, e aplica o teto de 8 itens.

     ATENÇÃO — comportamento preservado do original: a lista é
     separada por vírgula, então "1,5" resulta em 1 e 5, não em
     1.5. Decimal com vírgula não é suportado neste campo.     */
  function parsePresets(raw, min, max, cap) {
    const limit = cap == null ? 8 : cap;
    return [...new Set(String(raw)
      .split(',')
      .map((s) => parseFloat(s.trim().replace(',', '.')))
      .filter((n) => Number.isFinite(n) && n >= min && n <= max))]
      .slice(0, limit);
  }

  /* Trilho de velocidade. O original fica no meio, e a escala abre perto dele:
     metade do trilho vai do mínimo a 100% e a outra metade de 100% ao máximo,
     com mais espaço entre 75% e 135%, onde ficam quase todas as versões.
     Posição de 0 a 100. */
  const RATE_CURVE = 0.6;
  function rateToTrack(v, lo, hi) {
    if (!(lo < 100 && hi > 100)) return ((v - lo) / (hi - lo)) * 100;
    const end = v < 100 ? lo : hi;
    const t = Math.min(1, Math.max(0, Math.log(v / 100) / Math.log(end / 100)));
    return 50 + (v < 100 ? -50 : 50) * t ** RATE_CURVE;
  }
  function trackToRate(pos, lo, hi) {
    if (!(lo < 100 && hi > 100)) return lo + (pos / 100) * (hi - lo);
    const side = (pos - 50) / 50;
    const end = side < 0 ? lo : hi;
    return 100 * (end / 100) ** (Math.min(1, Math.abs(side)) ** (1 / RATE_CURVE));
  }

  /* Marcas do trilho: os limites, o original e valores redondos entre eles,
     sem encostar uma na outra. */
  function rateMarks(lo, hi) {
    const marks = [lo, hi];
    for (const v of [100, 50, 200, 75, 150]) {
      if (v <= lo || v >= hi) continue;
      const at = rateToTrack(v, lo, hi);
      if (marks.every((m) => Math.abs(rateToTrack(m, lo, hi) - at) >= 14)) marks.push(v);
    }
    return marks.sort((a, b) => a - b);
  }

  /* ── tamanho ────────────────────────────────────────────*/
  function fmtBytes(b) {
    if (!b) return DASH;
    const u = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
    return `${(b / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
  }

  /* ── arquivo de origem ─────────────────────────────────
     Nome para leitura: sem extensão e com a barra de volta. O yt-dlp troca
     "/" por "⧸" (U+29F8) porque nome de arquivo não pode ter barra. */
  function sourceTitle(name) {
    const text = String(name || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/\u29f8/g, '/').trim();
    return text || DASH;
  }
  function sourceFormat(name) {
    const match = String(name || '').match(/\.([a-z0-9]{2,5})$/i);
    return match ? match[1].toUpperCase() : '';
  }
  /* 48000 → "48 kHz", 44100 → "44.1 kHz". */
  function fmtSampleRate(hz) {
    const value = Number(hz);
    if (!(value > 0)) return DASH;
    return `${Number((value / 1000).toFixed(1))} kHz`;
  }
  function channelLabel(count) {
    const value = Number(count);
    if (!(value > 0)) return DASH;
    return value === 1 ? 'Mono' : value === 2 ? 'Estéreo' : `${value} canais`;
  }

  /* ── régua ──────────────────────────────────────────────
     Menor passo "redondo" que cobre o alvo, para os ticks não
     caírem em valores arbitrários ao mudar o zoom. */
  function niceStep(target) {
    const steps = [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    for (const s of steps) if (s >= target) return s;
    return 3600;
  }

  /* ── nome do arquivo exportado ──────────────────────────
     Camada 1: substituição de tokens do template.
     Camada 2: saneamento para o sistema de arquivos.
     Separadas porque o saneamento também serve a nomes que
     não vêm de template (títulos remotos, por exemplo).      */
  const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const FS_ILLEGAL = /[\\/:*?"<>|\n\r\t]+/g;
  const TRAILING = /[. ]+$/g;
  const STEM_MAX = 176;   // 176 + '.wav' fica longe dos limites do Windows

  const stripExt = (n) => String(n == null ? '' : n).replace(/\.[^.]+$/, '');

  /* Um passe de saneamento: caracteres ilegais, espaços nas
     pontas e ponto/espaço final (que o Windows descarta). */
  const scrub = (s) => String(s).replace(FS_ILLEGAL, '-').trim().replace(TRAILING, '');

  function sanitizeStem(name, fallback) {
    const fb = fallback || 'audio';
    /* O original aplica o saneamento duas vezes: uma no nome
       resolvido e outra no resultado do fallback. Preservado
       porque o segundo passe é o que limpa o próprio fallback
       — nomes como "..." só sobram vazios depois do segundo
       passe, e é 'audio' (não o fallback) que os resgata. */
    const first = scrub(name);
    const stem = scrub(first || fb) || 'audio';
    const chars = Array.from(stem);
    let safe = (chars.length > STEM_MAX ? chars.slice(0, STEM_MAX).join('') : stem).replace(TRAILING, '') || 'audio';
    if (RESERVED_WIN.test(safe)) safe = `_${safe}`;
    return safe;
  }

  /* Tokens: {nome} {rate} {mult} {st} {sr} {data}
     Decimais usam '-' em vez de '.' para não competir com a
     extensão do arquivo. */
  const localDate = (d) => [
    d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'),
  ].join('-');
  function outNameTokens(ctx) {
    const c = ctx || {};
    const base = stripExt(c.name) || 'audio';
    const r = Number(c.rate);
    const st = 12 * Math.log2(r / 100);
    const dec = (n, d) => n.toFixed(d).replace('.', '-');
    return {
      nome: base,
      rate: dec(r, 1),
      mult: dec(r / 100, 2),
      st: `${st >= 0 ? '+' : '-'}${dec(Math.abs(st), 1)}`,
      sr: String(c.sampleRate),
      data: localDate(c.date || new Date()),
    };
  }

  function outName(template, ctx) {
    const tokens = outNameTokens(ctx);
    const raw = String(template).replace(/\{(\w+)\}/g, (m, k) => (k in tokens ? tokens[k] : m));
    return `${sanitizeStem(raw, tokens.nome)}.${(ctx && ctx.format) || 'wav'}`;
  }

  /* Sample rate efetivo da exportação: 'source' herda da
     mídia; qualquer outro valor é a taxa explícita. O AAC do M4A
     só é garantido nos navegadores em 44,1 e 48 kHz. */
  function outSampleRate(setting, sourceRate, format) {
    const rate = setting === 'source' ? (sourceRate || 44100) : parseInt(setting, 10);
    return format === 'm4a' ? (rate % 11025 === 0 && rate <= 44100 ? 44100 : 48000) : rate;
  }

  /* Volume do M4A. O AAC reconstrói picos um pouco acima do original, então o
     teto fica abaixo de 1 mesmo sem normalizar. */
  const M4A_CEILING = 0.98;
  function exportGain(chans, { normalize = false, ceiling = 0 }) {
    let peak = 0;
    for (const data of chans) for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (v > peak) peak = v; }
    if (normalize && peak > 1e-6) return Math.min(M4A_CEILING, 10 ** (ceiling / 20)) / peak;
    return peak > M4A_CEILING ? M4A_CEILING / peak : 1;
  }

  /* ── canvas / DPR ───────────────────────────────────────
     O backing store é o único lugar que arredonda. O tamanho
     CSS pode ser fracionário (zoom de browser, escala do
     Windows) e não deve ser arredondado antes da conta.      */
  const DPR_MIN = 0.5, DPR_MAX = 3;
  const CSS_TOLERANCE = 0.05;     // CSS px
  const DPR_TOLERANCE = 0.0001;

  const dprClamp = (raw) => clamp(Number(raw) || 1, DPR_MIN, DPR_MAX);
  const sizeChanged = (a, b) => Math.abs(a - b) > CSS_TOLERANCE;
  const dprChanged = (a, b) => Math.abs(a - b) > DPR_TOLERANCE;

  /* Dimensão física do bitmap para um tamanho CSS + DPR. */
  const backingSize = (cssSize, dpr) => Math.max(1, Math.round(cssSize * dpr));

  /* Escala efetiva do contexto: razão entre o bitmap real e o
     tamanho lógico, não o DPR bruto. É isso que mantém o
     desenho alinhado quando o arredondamento muda a razão.   */
  function canvasScale(cssW, cssH, dpr) {
    const bw = backingSize(cssW, dpr);
    const bh = backingSize(cssH, dpr);
    return { bw, bh, sx: bw / cssW, sy: bh / cssH };
  }

  /* Alinha uma coordenada lógica à grade física, para o
     playhead não tremer em DPR fracionário. */
  const snapToDevice = (x, scale) => Math.round(x * scale) / scale;

  /* ── mapeamento de ponteiro ─────────────────────────────
     clientX chega em espaço CSS e precisa virar espaço lógico
     do canvas antes de qualquer conversão para tempo. O clamp
     no espaço CSS evita erro acumulado perto das bordas.     */
  const pointerToLogical = (clientX, rectLeft, rectWidth, logicalW) => {
    const localCss = clamp(clientX - rectLeft, 0, rectWidth);
    return (localCss / rectWidth) * logicalW;
  };

  /* ── janela visível da waveform ─────────────────────────*/
  const viewDuration = (duration, zoom) => (duration || 0) / zoom;
  const srcToX = (t, view, viewDur, W) => ((t - view) / viewDur) * W;
  const xToSrc = (x, view, viewDur, W) => view + (x / W) * viewDur;
  const clampView = (view, duration, viewDur) => clamp(view, 0, Math.max(0, (duration || 0) - viewDur));

  /* ── vectorscope estéreo ───────────────────────────────
     Rotação ortonormal de L/R para Side/Mid. Mono permanece
     vertical; diferenças de fase abrem a figura no eixo X. */
  /* Sem corte seco: um corte em ±1 empilhava as partículas numa linha (a
     "parede") e, somado ao corte de cada canal, desenhava um octógono. Até
     VECTOR_KNEE o mapeamento é linear; acima disso o valor se aproxima de
     VECTOR_CEIL cada vez mais devagar. Como o teto passa um pouco de 1, os
     picos mais altos saem pela borda do quadro em vez de se acumular nela. */
  const VECTOR_KNEE = 0.75;
  const VECTOR_CEIL = 1.35;
  function softVector(v) {
    const a = Math.abs(v);
    if (a <= VECTOR_KNEE) return v;
    const room = VECTOR_CEIL - VECTOR_KNEE;
    // u / (1 + u): mesma inclinação da parte linear no joelho e, ao contrário
    // de tanh, nunca satura em ponto flutuante (sempre cresce um pouco).
    const u = (a - VECTOR_KNEE) / room;
    return Math.sign(v) * (VECTOR_KNEE + room * (u / (1 + u)));
  }

  function stereoVectorPoint(left, right, gain = 1) {
    const l = Number.isFinite(left) ? left : 0;
    const r = Number.isFinite(right) ? right : 0;
    const g = Number.isFinite(gain) ? Math.max(0, gain) : 1;
    const k = Math.SQRT1_2 * g;
    return {
      x: softVector((l - r) * k),
      y: softVector((l + r) * k),
    };
  }

  /* Orçamento visual proporcional à área, limitado para que
     Focus Mode e popout não elevem o custo sem necessidade. */
  function stereoVectorStride(length, width, height, density = 1) {
    const n = Math.max(0, Math.floor(Number(length) || 0));
    if (!n) return 1;
    const area = Math.max(1, (Number(width) || 1) * (Number(height) || 1));
    const d = clamp(Number(density) || 1, 0.25, 2);
    const budget = clamp(Math.round(Math.sqrt(area) * 2 * d), 48, 1800);
    return Math.max(1, Math.ceil(n / budget));
  }

  /* ── trecho A-B ────────────────────────────────────────
     Tempos na fonte, em segundos. Menor que REGION_MIN não dá para ouvir nem
     repetir sem estalar, então não vira trecho. */
  const REGION_MIN = 0.1;
  function region(a, b, duration) {
    const max = Number(duration) || 0;
    const x = clamp(Number(a) || 0, 0, max);
    const y = clamp(Number(b) || 0, 0, max);
    const start = Math.min(x, y), end = Math.max(x, y);
    return end - start >= REGION_MIN ? { start, end } : null;
  }

  /* ── reverb ─────────────────────────────────────────────
     Quanto passa direto e quanto passa pelo eco, para um valor de 0 a 100. O
     som direto cai um pouco para a soma não estourar. */
  const REVERB_SECONDS = 2.6;
  function reverbMix(amount) {
    const k = clamp(Number(amount) || 0, 0, 100) / 100;
    return { dry: 1 - 0.35 * k, wet: 0.75 * k };
  }

  /* Resposta de uma sala: ruído que some aos poucos e perde os agudos antes dos
     graves. A sequência é fixa (mesma semente), então o arquivo exportado tem o
     mesmo reverb que se ouviu. */
  function reverbImpulse(sampleRate, channel, seconds = REVERB_SECONDS) {
    const n = Math.max(1, Math.round(sampleRate * seconds));
    const out = new Float32Array(n);
    let seed = 0x9E3779B9 ^ ((channel + 1) * 0x85EBCA6B);
    let low = 0;
    const attack = sampleRate * 0.012;
    // O filtro anda por amostra: sem acertar pela taxa, a 96 kHz o eco soaria mais agudo.
    const pace = 48000 / sampleRate;
    for (let i = 0; i < n; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const noise = seed / 0x80000000;
      const t = i / n;
      low += (noise - low) * (1 - (0.96 - 0.55 * (1 - t) ** 2) ** pace);
      out[i] = low * Math.min(1, i / attack) * 10 ** (-3 * t);
    }
    return out;
  }

  /* ── graves e 8D ───────────────────────────────────────
     Graves: reforço de até 12 dB abaixo de BASS_HZ. O nível geral cai junto
     para a soma não estourar. 8D: até onde o som vai para cada lado, numa volta
     de SPIN_SECONDS; nunca some de um dos ouvidos. */
  const BASS_HZ = 110;
  const SPIN_SECONDS = 8;
  const share = (amount) => clamp(Number(amount) || 0, 0, 100) / 100;
  function bassMix(amount) {
    const k = share(amount);
    return { boost: 12 * k, trim: 10 ** ((-4 * k) / 20) };
  }
  const spinDepth = (amount) => 0.88 * share(amount);

  /* Efeitos com intensidade de 0 a 100, na ordem da tela. */
  const EFFECTS = ['reverb', 'bass', 'spin'];

  /* Combinações prontas de velocidade e efeitos. */
  const STYLES = [
    { id: 'original', name: 'Original', rate: 100, reverb: 0, bass: 0, spin: 0 },
    { id: 'slowed', name: 'Slowed', rate: 85, reverb: 40, bass: 30, spin: 0 },
    { id: 'nightcore', name: 'Nightcore', rate: 125, reverb: 10, bass: 15, spin: 0 },
    { id: 'spin', name: '8D', rate: 100, reverb: 25, bass: 10, spin: 75 },
  ];

  /* ── parada de fita ────────────────────────────────────
     p vai de 0 a 1. A velocidade cai primeiro e o volume acompanha, chegando a
     zero junto com ela: o navegador não toca abaixo de 0,0625, e sem a queda do
     volume o som seria cortado ali. */
  const TAPE_HOLD = 0.2;
  function tapeBrake(p) {
    const k = clamp(Number(p) || 0, 0, 1);
    const fade = clamp((k - TAPE_HOLD) / (1 - TAPE_HOLD), 0, 1);
    return {
      rate: (1 - k) ** 1.4,
      gain: k >= 1 ? 0 : Math.cos((fade * Math.PI) / 2) ** 2,
    };
  }

  /* ── areia (figuras de Chladni) ────────────────────────
     Numa placa que vibra, a areia para onde ela não se mexe. Cada tom tem a sua
     figura: n e m contam as ondas em cada direção, e quanto mais agudo o som,
     mais linhas. */
  const SAND_MODES = (() => {
    const out = [];
    for (let n = 1; n <= 8; n++) for (let m = n + 1; m <= 9; m++) out.push([n, m]);
    return out.sort((a, b) => (a[0] ** 2 + a[1] ** 2) - (b[0] ** 2 + b[1] ** 2) || a[0] - b[0]);
  })();
  const SAND_LOW = 70, SAND_HIGH = 3200;
  /* bins: espectro em bytes (getByteFrequencyData). */
  function sandTone(bins, sampleRate) {
    const step = sampleRate / 2 / bins.length;
    const from = Math.max(1, Math.floor(SAND_LOW / step));
    const to = Math.min(bins.length - 1, Math.ceil(SAND_HIGH / step));
    let best = 0, at = 0, sum = 0;
    for (let i = from; i <= to; i++) {
      const v = bins[i] / 255;
      sum += v * v;
      // Os graves têm sempre mais energia; sem o peso, a figura nunca mudaria.
      const score = v * v * (i * step) ** 0.45;
      if (score > best) { best = score; at = i; }
    }
    if (!at) return { n: 0, m: 0, level: 0 };
    const place = Math.log((at * step) / SAND_LOW) / Math.log(SAND_HIGH / SAND_LOW);
    const [n, m] = SAND_MODES[Math.round(clamp(place, 0, 1) * (SAND_MODES.length - 1))];
    return { n, m, level: clamp(Math.sqrt(sum / (to - from + 1)) * 1.5, 0, 1) };
  }
  function plateHeight(x, y, n, m) {
    const a = Math.PI * x, b = Math.PI * y;
    return Math.cos(n * a) * Math.cos(m * b) - Math.cos(m * a) * Math.cos(n * b);
  }

  /* ── som em faixas ─────────────────────────────────────
     Do grave ao agudo, com a mesma distância musical entre as faixas. Cada valor
     vai de 0 a 1. */
  const BANDS = 48, BAND_LOW = 40, BAND_HIGH = 11000;
  function soundBands(bins, sampleRate, count = BANDS) {
    const out = new Float32Array(count);
    const step = sampleRate / 2 / bins.length;
    const edge = (i) => (BAND_LOW * (BAND_HIGH / BAND_LOW) ** (i / count)) / step;
    for (let i = 0; i < count; i++) {
      const from = edge(i), to = edge(i + 1);
      let v = 0;
      if (to - from < 1) {
        // No grave uma faixa é mais fina que um ponto do espectro.
        const mid = (from + to) / 2, k = Math.floor(mid);
        v = (bins[k] || 0) + ((bins[k + 1] || 0) - (bins[k] || 0)) * (mid - k);
      } else {
        for (let k = Math.floor(from); k < to && k < bins.length; k++) v = Math.max(v, bins[k]);
      }
      // O agudo tem sempre menos energia; o peso deixa as pontas comparáveis.
      out[i] = clamp((v / 255) ** 1.7 * (0.75 + 0.6 * (i / count)), 0, 1);
    }
    return out;
  }

  /* Ouvido dos visualizadores: faixas, nível por região e contagem de batidas. O
     nível se ajusta devagar, para música gravada baixo também mover o desenho.
     As batidas são um contador porque nem todo desenho recebe todos os quadros. */
  function createEar() {
    let peak = 0.5, usual = 0, lastBeat = -1e9, beats = 0, hit = 0, last = null;
    let recent = []; // grave dos últimos 80 ms
    const mean = (list, from, to) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += list[i];
      return sum / (to - from);
    };
    return {
      hear(bins, sampleRate, ts) {
        const dt = last === null ? 1 : clamp((ts - last) / 16.7, 0, 6);
        last = ts;
        const bands = soundBands(bins, sampleRate);
        let top = 0;
        for (const v of bands) if (v > top) top = v;
        peak = Math.max(top, 0.18, peak * 0.998 ** dt);
        for (let i = 0; i < bands.length; i++) bands[i] = Math.min(1, bands[i] / peak);
        const low = mean(bands, 0, 13), mid = mean(bands, 13, 32), high = mean(bands, 32, BANDS);
        // Golpe é o grave que sobe depressa. A conta olha um intervalo de tempo, e
        // não o quadro anterior, para dar o mesmo resultado a 30 ou a 144 quadros.
        recent = recent.filter((past) => ts - past.ts <= 80 && past.ts <= ts);
        const rise = recent.length ? low - Math.min(...recent.map((past) => past.low)) : 0;
        recent.push({ ts, low });
        if (rise > 0.07 && low > usual + 0.04 && Math.abs(ts - lastBeat) > 170) {
          beats++;
          lastBeat = ts;
          hit = clamp(0.15 + rise * 2, 0.15, 1);
        }
        usual += (low - usual) * Math.min(1, 0.05 * dt);
        return { bands, low, mid, high, level: mean(bands, 0, BANDS), beats, hit };
      },
    };
  }

  /* ── disco em relevo ───────────────────────────────────
     Altura do sulco, do instante atual para trás: a posição 0 está embaixo da
     agulha e cada volta tem steps pontos. Sai da própria forma de onda, então
     buscar uma posição ou pausar mostra o sulco certo. */
  const TURN_SECONDS = 1.8; // 33 rotações por minuto
  function grooveLevels(peaks, time, duration, turns, steps) {
    const out = new Float32Array(turns * steps);
    const { min, max, n, gain } = peaks;
    if (!(duration > 0)) return out;
    const each = TURN_SECONDS / steps;
    for (let i = 0; i < out.length; i++) {
      const t = time - i * each;
      if (t < 0) break;
      const at = Math.min(n - 1, Math.floor((t / duration) * n));
      out[i] = clamp(Math.max(-min[at], max[at]) * gain, 0, 1);
    }
    return out;
  }

  /* ── taxa de amostragem do arquivo ───────────────────
     O navegador decodifica na taxa da placa de som, então a taxa original só
     existe no cabeçalho do arquivo. Devolve 0 quando não reconhece o formato ou
     quando o número do cabeçalho não garante a taxa real do som. */
  function fileSampleRate(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tag = (o, text) => o + text.length <= b.length &&
      Array.prototype.every.call(text, (ch, i) => b[o + i] === ch.charCodeAt(0));
    const plausible = (hz) => (hz >= 8000 && hz <= 384000 ? hz : 0);
    /* No AAC com SBR (HE-AAC) o cabeçalho traz metade da taxa. Abaixo de
       32 kHz não dá para saber qual é o caso. */
    const aac = (hz) => (hz >= 32000 ? plausible(hz) : 0);
    try {
      if ((tag(0, 'RIFF') || tag(0, 'RF64')) && tag(8, 'WAVE')) {
        for (let o = 12; o + 8 <= b.length;) {
          const size = v.getUint32(o + 4, true);
          if (tag(o, 'fmt ')) return plausible(v.getUint32(o + 12, true));
          o += 8 + size + (size & 1);
        }
        return 0;
      }
      if (tag(0, 'fLaC')) return plausible((b[18] << 12) | (b[19] << 4) | (b[20] >> 4));
      if (tag(0, 'OggS')) {
        const data = 27 + b[26];
        if (tag(data, 'OpusHead')) return 48000;
        if (tag(data, '\x01vorbis')) return plausible(v.getUint32(data + 12, true));
        return 0;
      }
      if (v.getUint32(0) === 0x1A45DFA3) return webmRate(b, v, tag, plausible);
      if (tag(4, 'ftyp')) {
        for (let o = 0; o + 8 <= b.length;) {
          let size = v.getUint32(o);
          if (size === 1) size = Number(v.getBigUint64(o + 8));
          if (tag(o + 4, 'moov')) {
            const end = Math.min(b.length, size ? o + size : b.length) - 32;
            for (let i = o + 8; i < end; i++) {
              if (tag(i, 'mp4a')) return aac(v.getUint16(i + 28));
              if (tag(i, 'alac') || tag(i, 'fLaC')) return plausible(v.getUint16(i + 28));
              if (tag(i, 'Opus')) return 48000;
            }
            return 0;
          }
          if (size < 8) return 0;
          o += size;
        }
        return 0;
      }
      return mpegRate(b, tag, plausible, aac);
    } catch (_) {
      return 0; // arquivo cortado ou cabeçalho inválido
    }
  }

  function webmRate(b, v, tag, plausible) {
    const end = Math.min(b.length - 10, 65536);
    let rate = 0;
    for (let i = 0; i < end; i++) {
      if (tag(i, 'A_OPUS')) return 48000;
      if (b[i] !== 0xB5) continue; // SamplingFrequency
      if (b[i + 1] === 0x84) rate = rate || plausible(v.getFloat32(i + 2));
      else if (b[i + 1] === 0x88) rate = rate || plausible(v.getFloat64(i + 2));
    }
    return rate;
  }

  /* MP3 e AAC solto: a taxa vem no quadro. O quadro seguinte precisa começar
     onde este termina, para um par de bytes qualquer não passar por cabeçalho. */
  function mpegRate(b, tag, plausible, aac) {
    let start = 0;
    if (tag(0, 'ID3')) start = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
    const MP3 = [44100, 48000, 32000];
    const AAC = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];
    const V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
    const V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    const end = Math.min(b.length - 8, start + 65536);
    for (let i = start; i < end; i++) {
      if (b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) continue;
      const layer = (b[i + 1] >> 1) & 3;
      let hz = 0, size = 0, real = plausible;
      if (layer === 0 && (b[i + 1] & 0xF0) === 0xF0) {
        hz = AAC[(b[i + 2] >> 2) & 15] || 0;
        size = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
        real = aac;
      } else if (layer === 1) {
        const version = (b[i + 1] >> 3) & 3; // 3: MPEG 1, 2: MPEG 2, 0: MPEG 2.5
        const base = MP3[(b[i + 2] >> 2) & 3];
        const kbps = (version === 3 ? V1 : V2)[b[i + 2] >> 4];
        if (version === 1 || !base || !kbps) continue;
        hz = base / (version === 3 ? 1 : version === 2 ? 2 : 4);
        size = Math.floor(((version === 3 ? 144000 : 72000) * kbps) / hz) + ((b[i + 2] >> 1) & 1);
      }
      const next = i + size;
      if (hz && size > 4 && next + 1 < b.length && b[next] === 0xFF && (b[next + 1] & 0xFE) === (b[i + 1] & 0xFE)) return real(hz);
    }
    return 0;
  }

  /* A janela da onda persegue a música como uma mola sem rebote. A conta é a
     exata para o intervalo, então 60 e 144 quadros por segundo dão no mesmo. */
  const FOLLOW_PULL = 7;
  const FOLLOW_LAG = 2 / FOLLOW_PULL; // atraso, em segundos, atrás de um alvo que anda
  function followView({ view, speed }, target, dt) {
    const gap = view - target;
    const push = (speed + FOLLOW_PULL * gap) * dt;
    const fade = Math.exp(-FOLLOW_PULL * dt);
    return { view: target + (gap + push) * fade, speed: (speed - FOLLOW_PULL * push) * fade };
  }

  /* Busca por palavras em qualquer ordem, sem acento nem maiúscula. Cada uma vale
     pelo começo: “tema” não acha “Sistema”. */
  const plainWords = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  function hasWords(query, text) {
    const words = plainWords(query), all = plainWords(text);
    return words.length > 0 && words.every((word) => all.some((other) => other.startsWith(word)));
  }

  /* Roda do mouse e touchpad: o gesto em pixels, e quanto ele muda o zoom. Um
     clique da roda dá cerca de 1,2x; a pinça manda muitos passos pequenos. */
  const wheelPixels = ({ deltaY = 0, deltaMode = 0 }) => deltaY * (deltaMode === 1 ? 100 / 3 : deltaMode === 2 ? 100 : 1);
  const wheelZoom = (e) => Math.exp(-clamp(wheelPixels(e), -100, 100) * 0.0018);

  /* ── exportação ────────────────────────────────────────
     O que será renderizado, em amostras. step é quanto se anda na fonte a cada
     amostra de saída: junta velocidade e troca de taxa. */
  function exportPlan({ duration, sourceRate, channels, rate, sampleRate, reverb = 0, bass = 0, spin = 0, region: part = null }) {
    const from = part ? part.start : 0;
    const length = part ? part.end - part.start : duration;
    const out = rate / 100;
    const body = Math.max(1, Math.ceil((length / out) * sampleRate - 1e-6));
    const tail = reverb > 0 ? Math.round(REVERB_SECONDS * sampleRate) : 0;
    return {
      from: Math.round(from * sourceRate),
      step: (out * sourceRate) / sampleRate,
      body,                 // amostras da música
      frames: body + tail,  // com o eco que continua depois do fim
      // Os efeitos trabalham em estéreo: num arquivo 5.1 os outros canais sairiam mudos.
      channels: reverb > 0 || spin > 0 ? 2 : bass > 0 ? Math.min(2, channels) : channels,
    };
  }

  /* Troca de taxa com filtro (sinc com janela de Kaiser). O AudioBufferSource do
     navegador interpola em linha reta: acelerar criava notas falsas nos agudos e
     desacelerar abafava o som. Gerador pelo mesmo motivo de wavGen, e sem usar
     nada de fora porque o texto dela roda dentro do Worker. */
  function* resampleGen(input, from, step, frames) {
    const CROSSINGS = 32, PHASES = 512, BETA = 9;
    const cutoff = Math.min(1, 1 / step) * 0.96;
    const half = Math.ceil(CROSSINGS / cutoff);
    const taps = half * 2;
    const bessel = (x) => {
      let sum = 1, term = 1;
      for (let k = 1; k < 40; k++) { term *= (x / (2 * k)) ** 2; sum += term; }
      return sum;
    };
    const table = new Float32Array((PHASES + 1) * taps);
    for (let p = 0; p <= PHASES; p++) {
      const row = p * taps;
      let sum = 0;
      for (let k = 0; k < taps; k++) {
        const x = k - half + 1 - p / PHASES;
        const r = x / half;
        const win = r * r < 1 ? bessel(BETA * Math.sqrt(1 - r * r)) / bessel(BETA) : 0;
        const arg = Math.PI * x * cutoff;
        const h = (Math.abs(arg) < 1e-9 ? 1 : Math.sin(arg) / arg) * win;
        table[row + k] = h;
        sum += h;
      }
      for (let k = 0; k < taps; k++) table[row + k] /= sum;
    }
    const out = new Float32Array(frames);
    const len = input.length;
    for (let n = 0; n < frames; n++) {
      const pos = from + n * step;
      const i = Math.floor(pos);
      const phase = (pos - i) * PHASES;
      const p = Math.floor(phase);
      const f = phase - p;
      const a = p * taps, b = a + taps;
      const base = i - half + 1;
      const k0 = base < 0 ? -base : 0;
      const k1 = base + taps > len ? len - base : taps;
      let y = 0;
      for (let k = k0; k < k1; k++) {
        const h = table[a + k];
        y += input[base + k] * (h + f * (table[b + k] - h));
      }
      out[n] = y;
      if ((n & 0x3FFFF) === 0) yield;
    }
    return out;
  }

  return {
    MINUS, TIMES, DASH,
    resampleGen,
    fileSampleRate, exportPlan,
    clamp,
    pcmBytes, LONG_AUDIO_BYTES, fmtTime, parseTime, fmtClock, fmtBytes, niceStep,
    sourceTitle, sourceFormat, fmtSampleRate, channelLabel,
    rateText, rateSuffix, rateUnitLabel, parseRate, presetLabel,
    parsePresets, rateMarks, rateToTrack, trackToRate,
    stripExt, scrub, sanitizeStem, outNameTokens, outName, outSampleRate, M4A_CEILING, exportGain,
    RESERVED_WIN, STEM_MAX,
    DPR_MIN, DPR_MAX, CSS_TOLERANCE, DPR_TOLERANCE,
    dprClamp, sizeChanged, dprChanged, backingSize, canvasScale, snapToDevice,
    pointerToLogical,
    viewDuration, srcToX, xToSrc, clampView, FOLLOW_LAG, followView, hasWords, wheelPixels, wheelZoom,
    stereoVectorPoint, stereoVectorStride,
    REGION_MIN, region,
    REVERB_SECONDS, reverbMix, reverbImpulse,
    BASS_HZ, bassMix, SPIN_SECONDS, spinDepth, EFFECTS, STYLES,
    tapeBrake,
    SAND_MODES, sandTone, plateHeight, TURN_SECONDS, grooveLevels,
    soundBands, createEar,
  };
});
