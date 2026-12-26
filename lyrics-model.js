/* Letra: leitura de LRC, linha atual, busca e movimento. Só contas, sem tela. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LyricsModel = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_LINES = 2000;
  const MAX_CHARS = 400;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  /* ── LRC ── */
  const STAMP = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;
  const META = /^\s*\[(?:(ti|ar|al|au|by|re|ve|la|id|tool|length|offset):|#)(.*)\]\s*$/i;

  function parse(raw) {
    const timed = [];
    const every = [];   // o arquivo todo, na ordem, para a letra sem tempo
    let loose = 0;
    let shift = 0;
    for (const source of String(raw || '').replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
      if (timed.length >= MAX_LINES || every.length >= MAX_LINES) break;
      let rest = source;
      const times = [];
      for (let m = STAMP.exec(rest); m; m = STAMP.exec(rest)) {
        times.push(+m[1] * 60 + +m[2] + (m[3] ? +m[3] / 10 ** m[3].length : 0));
        rest = rest.slice(m[0].length);
      }
      const meta = !times.length && META.exec(rest);
      if (meta) {
        if (/^offset$/i.test(meta[1])) shift = (parseFloat(meta[2]) || 0) / 1000;
        continue;
      }
      // LRC com tempo por palavra: <00:10.50> no meio do texto.
      const text = rest.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
      times.forEach((t) => timed.push({ t, text }));
      every.push({ text });
      if (!times.length && text) loose++;
    }
    // Com mais linhas soltas do que marcadas, seguir os tempos esconderia a letra.
    const sung = timed.filter((line) => line.text).length;
    if (!sung || loose > sung) {
      while (every.length && !every[0].text) every.shift();
      while (every.length && !every[every.length - 1].text) every.pop();
      return { synced: false, lines: every };
    }
    const lines = [];
    for (const { t, text } of timed.sort((a, b) => a.t - b.t).slice(0, MAX_LINES)) {
      const at = Math.max(0, Math.round((t - shift) * 1000) / 1000);
      const last = lines[lines.length - 1];
      if (last && last.t === at && last.text && text) last.text += `\n${text}`;
      else lines.push({ t: at, text });
    }
    return { synced: true, lines };
  }

  /* ── linhas da tela ──
     Um intervalo sem voz ganha uma linha própria, a dos três pontos. Ele começa
     na linha vazia do LRC; sem ela, depois de um tempo estimado de canto. */
  const GAP_MIN = 4;
  const GAP_GUESS = 10;
  function rows(lines) {
    const out = [];
    const sung = lines.filter((line) => line.text);
    if (sung.length && sung[0].t >= GAP_MIN) out.push({ gap: true, t: 0, end: sung[0].t });
    sung.forEach((line, i) => {
      const next = sung[i + 1] ? sung[i + 1].t : Infinity;
      let end = next;
      if (next !== Infinity) {
        const blank = lines.find((other) => !other.text && other.t > line.t && other.t < next);
        const voiced = blank ? blank.t
          : next - line.t >= GAP_GUESS ? line.t + clamp(1 + line.text.length * 0.09, 2.5, 7) : next;
        if (next - voiced >= GAP_MIN) end = voiced;
      }
      out.push({ t: line.t, end, text: line.text });
      if (end < next) out.push({ gap: true, t: end, end: next });
    });
    return out;
  }

  function activeRow(list, time) {
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].t <= time) lo = mid + 1; else hi = mid;
    }
    return lo - 1;
  }

  function gapFill(row, time) {
    const p = clamp((time - row.t) / (row.end - row.t || 1), 0, 1) * 3;
    return [0, 1, 2].map((i) => clamp(p - i, 0, 1));
  }

  /* ── busca ── */
  const NOISE = new RegExp(`\\s*[([{][^()[\\]{}]*\\b(?:${[
    'official', 'oficial', 'lyrics?', 'letra', 'legendado', 'tradu[cç][aã]o', 'clipe?', 'visuali[sz]er',
    '[aá]udio', 'v[ií]deo(?! ?game)', 'hd', 'hq', '4k', '1080p', 'mv', 'm/v', 'feat\\.?', 'ft\\.?', 'part\\.(?!\\s*\\d)', 'prod\\.?', 'karaoke',
    'remaster(?:ed|izado)?', 'explicit',
  ].join('|')})(?![\\p{L}\\d])[^()[\\]{}]*[)\\]}]`, 'giu');
  const isNoise = (words) => !`(${words.replace(/[()[\]{}]/g, ' ')})`.replace(NOISE, '');
  const REMASTER = /\s+[-–—]\s+(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed|izad[oa])?\b.*$/i;
  // "- Ao Vivo" no fim é a versão da música; o traço não separa o artista.
  const VERSION = /\s+[-–—]\s+(?:(?:ao vivo|ac[uú]stic[oa]|acoustic|instrumental|radio edit|(?:single|album|extended|original) (?:version|mix)|demo)(?:\s.*)?|live(?:\s+(?:at|in|from|on|version|session)\s.*)?|[^-–—]*\bremix)$/i;
  const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const tight = (value) => fold(value).replace(/ /g, '');

  function guessSong({ title = '', byline = '' } = {}) {
    const whole = String(title).replace(/\.(?:mp3|wav|flac|ogg|opus|m4a|aac|webm|mp4)$/i, '').trim();
    const channel = String(byline).replace(/\s*-\s*Topic$/i, '').replace(/\s*VEVO$/i, '').replace(/\s+(?:Oficial|Official)$/i, '').trim();
    // Nos canais automáticos do YouTube, o título é só o nome da música.
    const topic = /\s-\s*Topic$/i.test(byline);
    const isChannel = (text) => Boolean(channel) && tight(text) === tight(channel);
    const parts = whole.replace(/^\d{1,3}\s*[.)]\s+/, '').replace(NOISE, '').split(/\s*[|｜]\s*/).filter((part, i) => part && (!i || !isNoise(part)));
    let clean = (parts[0] || '').replace(REMASTER, '').replace(/\s{2,}/g, ' ').trim() || whole;
    let suffix = '';
    const version = VERSION.exec(clean);
    if (version && !isChannel(clean.slice(0, version.index))) {
      suffix = version[0];
      clean = clean.slice(0, version.index);
    }
    const cut = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/) || (parts.length === 2 && [clean, clean, parts[1]]);
    if (!cut || (topic && !isChannel(cut[1]) && !isChannel(cut[2]))) return { title: clean + suffix, artist: channel };
    // Alguns canais escrevem "música - artista".
    if (isChannel(cut[2])) return { title: cut[1].trim() + suffix, artist: cut[2].trim() };
    return { title: cut[2].trim() + suffix, artist: cut[1].trim() };
  }

  const same = (a, b) => Boolean(tight(a)) && tight(a) === tight(b);
  // Palavras inteiras: "Banda X" está em "Banda X, Fulano", e não em "Banda Xisto".
  const holds = (a, b) => Boolean(fold(b)) && ` ${fold(a)} `.includes(` ${fold(b)} `);
  const near = (a, b) => same(a, b) || holds(a, b) || holds(b, a);
  const drift = (result, song) => (result.duration > 0 && song.duration > 0 ? Math.abs(result.duration - song.duration) : 30);
  function rank(results, song) {
    const score = (result) => (result.synced ? 0 : 100) + Math.min(40, drift(result, song))
      + (same(result.title, song.title) ? 0 : near(result.title, song.title) ? 8 : 20) + (!song.artist || near(result.artist, song.artist) ? 0 : 20);
    return results.map((result, i) => ({ result, i, s: score(result) })).sort((a, b) => a.s - b.s || a.i - b.i).map(({ result }) => result);
  }
  const sureMatch = (result, song) => Boolean(result && result.synced && song.artist
    && same(result.title, song.title) && near(result.artist, song.artist) && drift(result, song) <= 3);

  const songKey = ({ name = '', duration = 0 } = {}) => `${fold(name)}|${Math.round(duration)}`;

  /* ── movimento ──
     Medido no vídeo de referência: cada linha anda numa mola sem balanço, e a de
     baixo sai 50 ms depois da de cima. A conta é exata, então 30 ou 144 quadros
     por segundo dão o mesmo caminho. d é a distância até o lugar da linha. */
  const SPRING = 12;
  function springStep(d, v, dt, w = SPRING) {
    const c = v + w * d;
    const e = Math.exp(-w * dt);
    return { d: (d + c * dt) * e, v: (v - w * c * dt) * e };
  }
  const rowDelay = (row, active) => 0.08 + 0.05 * clamp(row - active + 1, 0, 9);

  function lengthText(seconds) {
    const s = Math.round(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  const offsetText = (s) => `${s > 0 ? '+' : s < 0 ? '−' : ''}${Math.abs(s).toFixed(2).replace('.', ',')} s`;

  return { MAX_LINES, MAX_CHARS, parse, rows, activeRow, gapFill, guessSong, rank, sureMatch, songKey, springStep, rowDelay, lengthText, offsetText };
});
