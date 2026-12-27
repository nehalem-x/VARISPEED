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

  /* Uma linha com o tempo das palavras: <00:10.50> antes de cada uma, ou no meio dela
     para separar sílabas. Uma marca sem texto depois diz onde a voz para. Cada palavra
     guarda o pedaço do texto que é dela. */
  const TAG = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/;
  const seconds = (min, sec, frac) => +min * 60 + +sec + (frac ? +frac / 10 ** frac.length : 0);
  function timedText(rest, start) {
    const cuts = rest.split(TAG);
    const words = [];
    let text = '';
    let end;
    let ordered = true;
    for (let i = 0; i < cuts.length; i += 4) {
      const t = i ? seconds(cuts[i - 3], cuts[i - 2], cuts[i - 1]) : start;
      const piece = cuts[i].replace(/\s+/g, ' ');
      const last = words[words.length - 1];
      if (text.length > MAX_CHARS) break;
      if (piece.trim()) {
        if (last && t < last.t) ordered = false;
        const from = text.length + (piece.startsWith(' ') && text && !text.endsWith(' ') ? 1 : 0);
        text += piece.startsWith(' ') && (!text || text.endsWith(' ')) ? piece.slice(1) : piece;
        words.push({ t, from, to: text.trimEnd().length });
        end = undefined;
      } else {
        if (piece && text && !text.endsWith(' ')) text += ' ';
        if (i && last && t >= last.t) { last.end ??= t; end = t; }
      }
    }
    const whole = text.trimEnd().slice(0, MAX_CHARS);
    const kept = words.filter((word) => word.to <= MAX_CHARS);
    // Uma marca só, no começo de uma frase inteira, não diz o tempo das palavras.
    const useful = cuts.length > 1 && ordered && kept.length && (kept.length > 1 || (/^\s*$/.test(cuts[0]) && !whole.includes(' ')));
    return { text: whole, ...(end > start ? { end } : {}), ...(useful ? { words: kept } : {}) };
  }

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
        times.push(seconds(m[1], m[2], m[3]));
        rest = rest.slice(m[0].length);
      }
      const meta = !times.length && META.exec(rest);
      if (meta) {
        if (/^offset$/i.test(meta[1])) shift = (parseFloat(meta[2]) || 0) / 1000;
        continue;
      }
      // Num refrão com vários tempos, as marcas de palavra saíram de um deles.
      const mark = times.length > 1 && TAG.exec(rest);
      const from = mark ? seconds(mark[1], mark[2], mark[3]) + 0.05 : 0;
      const base = times.filter((t) => t <= from).reduce((a, b) => Math.max(a, b), -1);
      const home = base < 0 ? times[0] ?? 0 : base;
      const { text, end, words } = timedText(rest, home);
      times.slice(0, MAX_LINES - timed.length).forEach((t) => timed.push({ t, text, end: end + t - home, words: words?.map((word) => ({ ...word, t: word.t + t - home, end: word.end + t - home })) }));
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
    const place = (t) => Math.max(0, Math.round((t - shift) * 1000) / 1000);
    for (const { t, text, end, words } of timed.sort((a, b) => a.t - b.t).slice(0, MAX_LINES)) {
      const at = place(t);
      const last = lines[lines.length - 1];
      const joined = last && last.t === at && last.text && text;
      if (joined && last.text.length > MAX_CHARS * 3) continue;
      const line = joined ? last : { t: at, text };
      const skip = joined ? last.text.length + 1 : 0;
      if (joined) last.text += `\n${text}`; else lines.push(line);
      if (end >= t) line.end = Math.max(line.end ?? 0, place(end));
      if (words) line.words = [...(line.words || []), ...words.map((word) => ({ t: Math.max(at, place(word.t)), ...(word.end >= word.t ? { end: place(word.end) } : {}), from: word.from + skip, to: word.to + skip }))];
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
    const spoken = (line, next = Infinity) => (line.words ? Math.max(...wordSpans(line, next).map((word) => word.end)) : 0);
    // O fim marcado às vezes vem errado: a frase fica ao menos o tempo de ser cantada e lida.
    const guess = (line) => (line.end || line.words
      ? Math.max(line.end ?? 0, spoken(line), line.t + clamp(line.text.length * 0.06, 1, 3))
      : line.t + clamp(1 + line.text.length * 0.09, 2.5, 7));
    if (sung.length && sung[0].t >= GAP_MIN) out.push({ gap: true, t: 0, end: sung[0].t });
    sung.forEach((line, i) => {
      const next = sung[i + 1] ? sung[i + 1].t : Infinity;
      let end = next;
      if (next !== Infinity) {
        const blank = lines.find((other) => !other.text && other.t > line.t && other.t < next);
        const voiced = blank ? Math.max(blank.t, spoken(line, next))
          : line.end || line.words || next - line.t >= GAP_GUESS ? guess(line) : next;
        if (next - voiced >= GAP_MIN) end = voiced + (line.words ? WORD_STAY : 0);
      }
      out.push({ t: line.t, end, text: line.text, ...(line.words ? { words: wordSpans(line, next) } : {}) });
      if (end < next) out.push({ gap: true, t: end, end: next });
    });
    const last = sung[sung.length - 1];
    if (last) out[out.length - 1].voiced = Math.max(lines.find((line) => !line.text && line.t > last.t)?.t ?? guess(last), spoken(last));
    return out;
  }

  /* ── palavra por palavra ──
     Cada palavra acende do começo dela até a próxima. Se a próxima demora, a voz pode
     ter parado: a luz termina num tempo de canto normal e espera. Na última, sobra um
     instante com a frase inteira acesa antes de a linha trocar, e um pouco mais quando
     depois dela vem um trecho sem voz. */
  const WORD_REST = 0.3;
  const WORD_STAY = 0.5;
  function wordSpans(line, next) {
    return line.words.map((word, i) => {
      // Duas vozes podem dividir a linha, cada uma com os seus tempos em ordem.
      const after = line.words[i + 1]?.t >= word.t ? line.words[i + 1] : null;
      const natural = word.t + 0.4 + 0.14 * (word.to - word.from);
      const end = word.end ?? Math.min(natural, after ? after.t : line.end > word.t ? line.end : Infinity);
      return { from: word.from, to: word.to, t: word.t, end: Math.max(word.t + 0.08, after ? end : Math.min(end, next - Math.min(WORD_REST, (next - word.t) * 0.3))) };
    });
  }
  // Quanto da palavra já foi cantado, de 0 a 1. As pontas são arredondadas, sem tranco.
  const SOFT = 0.05;
  function sung(word, time) {
    const d = word.end - word.t;
    const ramp = (x) => (x <= 0 ? 0 : x < d ? x * x / (2 * d) : x - d / 2);
    return clamp((ramp(time - word.t + SOFT) - ramp(time - word.t - SOFT)) / (2 * SOFT), 0, 1);
  }
  /* Junta as letras de linePieces com as palavras marcadas. start é onde a frase começa
     no texto da linha. Uma escrita que não se separa pode cobrir várias marcas. */
  function wordGlyphs(groups, words, start = 0) {
    const out = [];
    let at = start, n = 0;
    for (const glyph of groups.flat()) {
      const to = at + glyph.length;
      const mine = glyph === ' ' ? [] : words.map((word, i) => i).filter((i) => words[i].from < to && words[i].to > at);
      if (mine.length) {
        const first = mine[0];
        if (out.at(-1)?.first !== first) out.push({ first, t: words[first].t, end: 0, glyphs: [] });
        const piece = out.at(-1);
        piece.end = Math.max(piece.end, words[mine.at(-1)].end);
        piece.glyphs.push(n);
      }
      at = to;
      n++;
    }
    return out.map(({ t, end, glyphs }) => ({ t, end, glyphs }));
  }

  function activeRow(list, time) {
    let lo = 0, hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].t <= time) lo = mid + 1; else hi = mid;
    }
    return lo - 1;
  }

  /* A cor muda um pouco antes da voz: quem chama soma LEAD ao tempo. Depois de uma linha
     com palavras, esse adiantamento diminui até a última palavra acabar de acender. */
  const LEAD = 0.12;
  const LEAVE_MIN = 90;
  const lit = (row) => Math.max(...row.words.map((word) => word.end));
  function late(list, i, rate) {
    if (!list[i - 1]?.words) return 0;
    const room = list[i].t - lit(list[i - 1]) - LEAVE_MIN / 1000 * rate;
    return LEAD * rate - clamp(room, 0, LEAD * rate);
  }
  const startOf = (list, i, rate = 1) => list[i].t + late(list, i, rate);
  function cueRow(list, time, rate = 1) {
    const row = activeRow(list, time);
    return row > 0 && time < startOf(list, row, rate) ? row - 1 : row;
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
      + (result.synced && !result.words ? 2 : 0) + (same(result.title, song.title) ? 0 : near(result.title, song.title) ? 8 : 20) + (!song.artist || near(result.artist, song.artist) ? 0 : 20);
    return results.map((result, i) => ({ result, i, s: score(result) })).sort((a, b) => a.s - b.s || a.i - b.i).map(({ result }) => result);
  }
  const sureMatch = (result, song) => Boolean(result && result.synced && song.artist
    && same(result.title, song.title) && near(result.artist, song.artist) && drift(result, song) <= 3);

  /* Alguns vídeos escrevem "música - artista", e o palpite sai trocado. Quando os
     resultados só batem com os nomes invertidos, vale a ordem deles. */
  function orient(results, song) {
    const turned = { ...song, title: song.artist, artist: song.title };
    const fits = (names) => results.some((result) => same(result.title, names.title) && near(result.artist, names.artist));
    return song.artist && !fits(song) && fits(turned) ? turned : song;
  }

  /* O banco guarda a mesma letra várias vezes. Cópias com o mesmo texto, os mesmos
     tempos e quase a mesma duração viram uma; as que combinam com a duração da música
     vêm separadas das outras versões. */
  const FIT = 3;
  function arrange(results, song) {
    const seen = [];
    for (const result of rank(results, song)) {
      const { synced, lines } = parse(result.synced || result.plain);
      const verses = lines.filter((line) => line.text);
      if (!verses.length) continue;
      const kind = result.words ? 'words' : synced ? 'lines' : 'text';
      const look = { text: fold(verses.map((line) => line.text).join(' ')), kind, times: verses.map((line) => line.t || 0), duration: result.duration };
      const copy = seen.findIndex(({ look: other }) => other.kind === look.kind && other.text === look.text
        && Math.abs(other.duration - look.duration) <= 2 && other.times.length === look.times.length
        && other.times.every((t, i) => Math.abs(t - look.times[i]) <= 1));
      const known = result.duration > 0 && song.duration > 0;
      const off = known ? Math.round(result.duration - song.duration) : null;
      const clean = guessSong({ title: result.title, byline: result.artist });
      const title = same(clean.artist, result.artist) ? clean.title : result.title;
      const album = near(result.album, title) ? '' : result.album;
      const fits = known && synced && Math.abs(result.duration - song.duration) <= FIT;
      if (copy >= 0 && (!fits || seen[copy].item.fits)) continue;
      const entry = { look, item: { result, title, album, kind, off, fits, first: verses[0].text.split('\n')[0] } };
      if (copy >= 0) seen[copy] = entry; else seen.push(entry);
    }
    const items = seen.map(({ item }) => item);
    return { best: items.filter((item) => item.fits), others: items.filter((item) => !item.fits) };
  }
  function offText(off) {
    if (off === null) return '';
    if (Math.abs(off) <= 1) return 'Mesma duração';
    return `${Math.abs(off) < 60 ? `${Math.abs(off)} s` : lengthText(Math.abs(off))} mais ${off > 0 ? 'longa' : 'curta'}`;
  }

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

  /* ── uma linha só ──
     A linha some um pouco antes da próxima, para uma não entrar por cima da outra.
     Os prazos contam no relógio de quem ouve: a velocidade encurta ou alonga. */
  const LINE_OUT = 340;
  const GLYPH_MS = 235;         // o glifo mais lento de Motion.ephemeral
  function lineTiming(list, i, rate = 1) {
    const span = list[i + 1] ? (list[i + 1].t - list[i].t) / rate * 1000 : Infinity;
    // Com o tempo das palavras, a frase chega logo: é a luz que segue a voz.
    if (list[i].words) {
      const next = list[i + 1];
      const room = next ? ((startOf(list, i + 1, rate) - lit(list[i])) / rate - LEAD) * 1000 : 0;
      return {
        enter: Math.min(420, span * 0.25),
        stretch: Math.min(1.2, span * 0.25 / GLYPH_MS),
        leave: next ? Math.min(clamp(room, LEAVE_MIN, LINE_OUT * 0.6), span * 0.2) : 0,
      };
    }
    return {
      enter: Math.min(1800, span * 0.4),
      stretch: Math.min(2, span * 0.25 / GLYPH_MS),
      leave: span === Infinity ? 0 : Math.min(LINE_OUT, span * 0.25),
    };
  }
  function lineCue(list, time, rate = 1) {
    const row = cueRow(list, time, rate);
    if (row < 0 || !list[row + 1]) return { row, out: false };
    return { row, out: (startOf(list, row + 1, rate) - time) / rate * 1000 < lineTiming(list, row, rate).leave };
  }

  /* ── desfecho ──
     A última linha fica na tela até a música acabar e acende quando a voz termina.
     Se a música acaba logo depois, acende antes, para dar tempo de ver. */
  const FINALE_MIN = 4;
  function finaleAt(list, duration, rate = 1) {
    const last = list[list.length - 1];
    if (!last) return Infinity;
    const end = duration > 0 ? duration : Infinity;
    // Com palavras, a luz do desfecho espera a frase toda acesa.
    if (last.words) return Math.max(last.t, Math.min(last.voiced, end - rate));
    return Math.max(last.t, Math.min(last.voiced, end - FINALE_MIN * rate));
  }

  /* O que entra de cada vez. Letra por letra, menos onde separar estraga a escrita:
     as que se ligam ou correm da direita para a esquerda entram por palavra. Cada
     grupo fica junto na quebra de linha; sem espaços, cada letra é um grupo. */
  const WHOLE = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Mongolian}]/u;
  const LOOSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}]/u;
  const letters = typeof Intl === 'object' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const split = (word) => (letters ? Array.from(letters.segment(word), (piece) => piece.segment) : word.match(/\P{M}\p{M}*/gu) || [word]);
  function linePieces(text) {
    const groups = [];
    const words = text.trim().split(/\s+/);
    words.forEach((word, i) => {
      if (LOOSE.test(word)) split(word).forEach((letter) => groups.push([letter]));
      else groups.push(WHOLE.test(word) ? [word] : split(word));
      if (i < words.length - 1) groups[groups.length - 1].push(' ');
    });
    return { groups, tight: LOOSE.test(text) };
  }
  const lineFit = (text) => clamp(Math.sqrt(34 / Math.max(1, text.length)), 0.4, 1);

  function lengthText(seconds) {
    const s = Math.round(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  const offsetText = (s) => `${s > 0 ? '+' : s < 0 ? '−' : ''}${Math.abs(s).toFixed(2).replace('.', ',')} s`;

  return { MAX_LINES, MAX_CHARS, FIT, LEAD, cueRow, startOf, parse, rows, sung, wordGlyphs, orient, arrange, offText, activeRow, gapFill, guessSong, rank, sureMatch, songKey, springStep, rowDelay, lineCue, lineTiming, linePieces, lineFit, finaleAt, lengthText, offsetText };
});
