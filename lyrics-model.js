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
  /* A voz pode segurar uma palavra. No fim da linha, o tempo marcado às vezes inclui o
     silêncio depois dela, então ele tem um limite. No meio, só conta como voz a espera
     curta e sem vírgula. */
  const HOLD = { min: 1.1, letter: 0.23, wait: 2.5, max: 4 };
  const SYLLABLE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
  const ms = (seconds) => Math.round(seconds * 1000) / 1000;
  function isHeld(text, lasts) {
    const d = ms(lasts);
    // Nessas escritas cada sinal já é uma sílaba, e vale por duas letras.
    const count = (text.match(/[\p{L}\p{N}]/gu) || []).length + (text.match(SYLLABLE) || []).length;
    return d >= HOLD.min && d >= HOLD.letter * count && !/\s/.test(text);
  }
  function wordSpans(line, next) {
    return line.words.map((word, i) => {
      const text = line.text.slice(word.from, word.to);
      // Duas vozes podem dividir a linha, cada uma com os seus tempos em ordem.
      const after = line.words[i + 1]?.t >= word.t ? line.words[i + 1] : null;
      const natural = word.t + 0.4 + 0.14 * (word.to - word.from);
      const waits = after && ms(after.t - word.t) <= HOLD.wait && !/[^\p{L}\p{M}\p{N}'’]$/u.test(text) && isHeld(text, after.t - word.t);
      const long = Math.max(natural, word.t + HOLD.max);
      const said = Math.min(long, word.end ?? Math.min(waits ? after.t : natural, after ? after.t : line.end > word.t ? line.end : Infinity));
      const end = Math.max(word.t + 0.08, after ? said : Math.min(said, next - Math.min(WORD_REST, (next - word.t) * 0.3)));
      return { from: word.from, to: word.to, t: word.t, end, ...((waits || word.end) && isHeld(text, end - word.t) ? { held: true } : {}) };
    });
  }
  /* Quanto uma letra da palavra prolongada está erguida, de 0 a 1. at é a distância dela
     até o começo da palavra, de 0 a 1. Ela sobe quando a luz chega, espera um pouco e
     volta; todas já voltaram SETTLE segundos depois da voz. */
  const SETTLE = 0.35;
  function swell(word, at, time) {
    if (!word.held) return 0;
    const d = word.end - word.t;
    const up = clamp(d * 0.3, 0.35, 0.9), down = up * 0.9;
    const from = word.t - 0.1 + at * (d - up * 0.3);
    const back = Math.min(from + up + d * 0.15, word.end + SETTLE - down);
    const force = 0.55 + 0.45 * clamp((d - HOLD.min) / 1.2, 0, 1);
    return force * smooth((time - from) / up) * (1 - smooth((time - back) / down));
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
        piece.held = Boolean(words[first].held) && piece.end === words[first].end;
        piece.glyphs.push(n);
      }
      at = to;
      n++;
    }
    return out.map(({ t, end, held, glyphs }) => ({ t, end, held, glyphs }));
  }

  // O tempo de cada grupo de letras, das marcas que caem dentro dele. Sem marca, null.
  function groupTimes(groups, words, start = 0) {
    let at = start;
    return groups.map((group) => {
      const from = at;
      at += group.join('').length;
      const mine = words.filter((word) => word.from < at && word.to > from);
      return mine.length ? { t: Math.min(...mine.map((word) => word.t)), end: Math.max(...mine.map((word) => word.end)) } : null;
    });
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

  /* ── o tempo das palavras vem de outra cópia ──
     O banco guarda a mesma letra várias vezes, e às vezes só uma das cópias tem o tempo de
     cada palavra. Quando os versos das duas batem, os tempos passam para a letra que não
     tem. shift é quanto uma cópia está adiantada em relação à outra. */
  const SAME = 0.4;             // segundos que o começo do mesmo verso pode variar entre as cópias
  const COVER = 0.6;            // parte dos versos que precisa bater
  const sign = (text) => /[\p{L}\p{N}]/u.test(text);
  // Todas as marcas quase no mesmo instante não dizem o tempo de cada palavra.
  const paced = (words) => words.length === 1 || words.at(-1).t - words[0].t > 0.05 * words.length;
  function lender(lines) {
    const verses = new Map();
    let found = 0;
    for (const line of lines) {
      // A tradução que divide o tempo com o verso fica de fora.
      const text = line.text.split('\n')[0], words = (line.words || []).filter((word) => word.from < text.length);
      const key = words.length && paced(words) && fold(text);
      if (!key) continue;
      const same = verses.get(key) || [];
      if (same.length < 20) same.push({ t: line.t, end: line.end, text, words });
      verses.set(key, same);
      found++;
    }
    return found && verses;
  }
  function lend(lines, verses) {
    const pairs = lines.flatMap((line) => (line.text ? (verses.get(fold(line.text.split('\n')[0])) || []).map((from) => from.t - line.t) : [])).sort((a, b) => a - b);
    let most = 0, shift = 0;
    for (let i = 0, j = 0; i < pairs.length; i++) {
      while (pairs[i] - pairs[j] > SAME) j++;
      if (i - j + 1 > most) { most = i - j + 1; shift = pairs[(i + j) >> 1]; }
    }
    const sung = lines.filter((line) => line.text).length;
    const from = lines.map((line) => (line.text && !line.words && (verses.get(fold(line.text.split('\n')[0])) || []).find((other) => Math.abs(other.t - line.t - shift) <= SAME)) || null);
    const count = from.filter(Boolean).length;
    return count >= 3 && count >= COVER * sung ? { from, shift, count } : null;
  }
  const mark = (t) => { const all = Math.max(0, Math.round(t * 1000)); return `${String(Math.floor(all / 60000)).padStart(2, '0')}:${String(Math.floor(all / 1000) % 60).padStart(2, '0')}.${String(all % 1000).padStart(3, '0')}`; };
  // Um verso de volta para LRC, com as marcas e o fim que ele já tinha.
  function written({ t, end, text, words = [] }) {
    const [first] = text.split('\n');
    return text.split('\n').map((part, n) => {
      const mine = n ? [] : words.filter((word) => word.from < first.length);
      const sung = mine.length ? mine.map((word, i) => `<${mark(word.t)}>${first.slice(i ? word.from : 0, mine[i + 1]?.from)}${word.end > word.t && !(word.end >= mine[i + 1]?.t) ? `<${mark(word.end)}>` : ''}`).join('') : part;
      return `[${mark(t)}]${sung}${!n && end > t && part && !(mine.at(-1)?.end > mine.at(-1)?.t) ? `<${mark(end)}>` : ''}`;
    }).join('\n');
  }
  function withTimes(lines, { from, shift }) {
    return lines.map((line, i) => {
      const [first, ...rest] = line.text.split('\n'), other = from[i];
      if (!other) return written(line);
      const { text, words } = other;
      // A escrita que fica é a da letra escolhida: cada marca vai para a mesma letra, contando só letras e números.
      const spots = [...first.matchAll(/./gu)].filter(([char]) => sign(char)).map(({ index }) => index);
      const fits = spots.length === [...text].filter(sign).length;
      const base = fits ? first : text;
      // O parêntese ou apóstrofo colado antes da palavra vai junto com ela.
      const open = (spot) => { const start = first.slice(0, spot).search(/\S+$/); return start >= 0 && !sign(first.slice(start, spot)) ? start : spot; };
      const at = (word) => (fits && first !== text ? open(spots[[...text.slice(0, word.from)].filter(sign).length] ?? first.length) : word.from);
      const cuts = words.map((word, n) => ({ ...word, at: n ? at(word) : 0 }))
        // Um sinal solto, como "&", cai no mesmo lugar da palavra seguinte: vale a marca da palavra.
        .filter((word, n, all) => !n || (word.at > 0 && word.at !== all[n + 1]?.at));
      // O verso começa com a primeira palavra, sem passar na frente dos vizinhos.
      const moved = Math.max(0, cuts[0].t - shift);
      const t = moved > (lines[i - 1]?.t ?? -1) + SAME && moved < (lines[i + 1]?.t ?? Infinity) - SAME ? moved : line.t;
      const sung = cuts.map((word, n) => {
        const piece = base.slice(word.at, cuts[n + 1]?.at), next = cuts[n + 1]?.t ?? Infinity;
        const end = word.end ?? (n === cuts.length - 1 ? other.end ?? line.end + shift : undefined);
        return `<${mark(word.t - shift)}>${piece}${end > word.t && end < next ? `<${mark(end - shift)}>` : ''}`;
      }).join('');
      return [sung, ...rest].map((part) => `[${mark(t)}]${part}`).join('\n');
    }).join('\n');
  }
  // Devolve a lista com as letras que deu para completar já com o tempo das palavras.
  function complete(results) {
    const read = results.map((result) => (result.synced ? parse(result.synced) : null));
    const lenders = results.map((result, i) => (result.words && read[i]?.synced ? lender(read[i].lines) : null)).filter(Boolean);
    if (!lenders.length) return results;
    return results.map((result, i) => {
      if (result.words || !read[i]?.synced) return result;
      const best = lenders.map((verses) => lend(read[i].lines, verses)).reduce((a, b) => (b && (!a || b.count > a.count) ? b : a), null);
      return best ? { ...result, synced: withTimes(read[i].lines, best), words: true } : result;
    });
  }

  /* O banco guarda a mesma letra várias vezes. Cópias com o mesmo texto, os mesmos
     tempos e quase a mesma duração viram uma; as que combinam com a duração da música
     vêm separadas das outras versões. */
  const FIT = 3;
  function arrange(results, song) {
    const seen = [];
    for (const result of rank(complete(results), song)) {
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
     A linha começa a sair um pouco antes da próxima e termina enquanto ela chega.
     Os prazos contam no relógio de quem ouve: a velocidade encurta ou alonga. */
  const LINE_OUT = 340;
  const GLYPH_MS = 235;         // o glifo mais lento de Motion.ephemeral
  // deep é a linha com profundidade.
  function lineTiming(list, i, rate = 1, deep = false) {
    const length = (n) => (list[n + 1] ? (list[n + 1].t - list[n].t) / rate * 1000 : Infinity);
    const span = length(i);
    const { enter, stretch, leave } = glyphTiming(list, i, rate, span);
    // Ao passar pela câmera, a linha ainda se desfaz enquanto a próxima vem de longe.
    const exit = deep && leave ? Math.min(560, leave + Math.min(320, length(i + 1) * 0.25)) : leave;
    return { enter, stretch, leave, exit, arrive: Math.min(1100, span * 0.5) };
  }
  function glyphTiming(list, i, rate, span) {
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

  /* ── profundidade ──
     Na linha única, as letras ficam num espaço com câmera. A linha chega de longe, cada
     palavra vem para perto quando é cantada e a linha passa pela câmera ao sair. As
     medidas são em tamanhos de letra da tela, e view é a distância até a câmera. */
  const DEPTH = { view: 8.3, back: -0.28, front: 0.35, far: -3.6, past: 2.4, shade: -0.83 };
  const smooth = (x) => { const p = clamp(x, 0, 1); return p * p * (3 - 2 * p); };
  // Dois balanços de tempos diferentes: a câmera flutua e não parece um pêndulo.
  // calm é quanto ela sossega quando cada linha já se mexe por conta própria.
  const camera = (t, calm = 0) => ({ yaw: (5.2 * Math.sin(t * 0.52) + 2.2 * Math.sin(t * 0.31 + 1)) * (1 - 0.65 * calm), pitch: 1.8 * Math.sin(t * 0.37 + 0.6) });
  // Quanto a palavra já veio para a frente. Começa um pouco antes da voz e passa do fim dela.
  const lift = (word, time) => smooth((time - word.t + LEAD) / (Math.max(0.5, word.end - word.t) + 0.35));
  // Uma mola sem balanço que parte parada: a letra já aparece antes de a palavra andar.
  const rest = (p) => 1 - (1 + 7 * p) * Math.exp(-7 * p);
  const arrival = (age, ms) => (ms > 0 ? rest(clamp(age / ms, 0, 1)) / rest(1) : 1);
  const passing = (age, ms) => smooth(age / (ms || 1)) ** 2;
  // Até onde a palavra pode vir sem encostar na vizinha. unit é o tamanho sem encolher.
  const reach = (size, width, unit) => Math.min(DEPTH.front * size, 0.08 * size * DEPTH.view * unit / (width / 2 || 1));
  // A chegada. A palavra espera a primeira letra dela aparecer; line é o avanço da linha
  // inteira. Com pouco tempo a linha vem de mais perto, para não passar correndo.
  function entering(age, delay, ms) {
    const far = DEPTH.far * Math.min(1, ms / 700);
    const come = arrival(age - delay, ms);
    return { come, deep: far * (1 - come), line: far * (1 - arrival(age, ms)) };
  }
  // A saída: quanto a linha já andou para a câmera e quanto da sombra já sumiu.
  const leaving = (age, ms) => ({ push: DEPTH.past * Math.min(1, ms / 420) * passing(age, ms), dim: smooth(age * 1.5 / (ms || 1)) });
  /* Onde a palavra está. x e y contam do centro da tela, size é o tamanho da letra e front,
     o lugar dela depois de cantada (reach). Perto da câmera tudo se afasta do centro: o
     deslocamento desfaz isso, e os centros seguem só o avanço da linha. Assim uma palavra
     que chega depois não passa por cima da vizinha, nem com a câmera virada (lean). A palavra
     sem tempo já fica na frente. turn vira a linha da palavra (rowTurn). */
  function place(word, { up, come, deep, line, push, dim }, unit, lean, turn = null) {
    const back = DEPTH.back * word.size, view = DEPTH.view * unit;
    const z = (word.timed ? back + (word.front - back) * up : 0) + deep * unit;
    const home = turn ? aim(word, turn, unit) : { x: word.x, y: word.y, z: 0 };
    const stay = (view - home.z - z) / (view - home.z - line * unit);
    const near = word.timed ? up : 0.6;
    const [side, tall] = [lean.yaw, lean.pitch].map((deg) => (line - deep) * unit * Math.tan(deg * Math.PI / 180));
    return {
      x: home.x * stay + side - word.x, y: home.y * stay - tall - word.y, z: home.z + z + push * unit,
      shade: { y: 0.05 + 0.08 * near, z: DEPTH.shade * unit, alpha: 0.42 * near * come * come * (1 - Math.min(1, dim)) },
    };
  }
  // O mesmo que rotateX(pitch) rotateY(yaw) rotateZ(roll) no CSS.
  function rotate({ x, y, z = 0 }, { yaw, pitch, roll = 0 }) {
    const [sy, cy, sp, cp, sr, cr] = [yaw, pitch, roll].flatMap((deg) => [Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180)]);
    const flat = x * cr - y * sr, tall = x * sr + y * cr;
    const side = flat * cy + z * sy, deep = z * cy - flat * sy;
    return { x: side, y: tall * cp - deep * sp, z: tall * sp + deep * cp };
  }
  /* O mesmo que perspective(view) rotateX(pitch) rotateY(yaw) no CSS. Devolve o ponto na
     tela e a matriz que deforma o que está em volta dele, já com a linha virada (turn). */
  function project(at, lean, view, turn = STRAIGHT) {
    const { x, y, z } = rotate(at, lean);
    const [across, down] = [{ x: 1, y: 0 }, { x: 0, y: 1 }].map((step) => rotate(rotate(step, turn), lean));
    const scale = view / (view - z), k = scale * scale / view;
    return {
      x: x * scale, y: y * scale, scale,
      a: across.x * scale + x * k * across.z, b: across.y * scale + y * k * across.z,
      c: down.x * scale + x * k * down.z, d: down.y * scale + y * k * down.z,
    };
  }

  /* ── cada linha do seu jeito ──
     Com profundidade, cada linha da frase vira em volta do próprio centro. Vistas de cima,
     as vizinhas formam um x: uma afunda à esquerda enquanto a outra afunda à direita. Com
     own, cada uma ainda tem um movimento só dela, que muda de uma frase para a outra. */
  const STRAIGHT = { yaw: 0, pitch: 0, roll: 0 };
  // O que cada jeito soma, com a força em 13 graus: giros em graus, x e z em tamanhos de letra.
  const WAYS = [
    { yaw: 2.4, pitch: 0, roll: 0, x: 0.2, z: 0.18 }, { yaw: 1.6, pitch: 0, roll: 0, x: 0, z: 0.7 },
    { yaw: 2, pitch: 8, roll: 0, x: 0, z: 0 }, { yaw: 1.8, pitch: 0, roll: 1.5, x: 0, z: 0.3 },
  ];
  const FORCE = 22;  // a força, em graus, em que as medidas de LIVE valem inteiras
  const CALM = 0.3;  // até esta distância do meio, em tamanhos de letra, a perspectiva age inteira
  const wayOf = (row) => (row.i + row.seed) % WAYS.length;
  function rowTurn(row, t, force, own) {
    const phase = Math.PI * (row.i + Math.floor(row.i / 2) / Math.ceil(row.count / 2));
    const turn = { x: 0, y: 0, z: 0, pitch: 0, roll: 0, yaw: -force * Math.tanh(1.4 * Math.sin(t * 0.42 + 0.9 + phase)) / Math.tanh(1.4) };
    const life = own * force / 13, tame = row.tame ?? 1, way = wayOf(row), most = WAYS[way];
    const wave = (speed, from) => Math.sin(t * speed + from) * life;
    if (way === 0) {
      turn.x = most.x * wave(0.61, phase);
      turn.z = most.z * wave(0.83, 1);
      turn.yaw += most.yaw * wave(0.9, 0);
    } else if (way === 1) {
      turn.z = most.z * wave(0.55, 2 + phase);
      turn.yaw += most.yaw * wave(0.71, 2);
    } else if (way === 2) {
      turn.pitch = most.pitch * tame * wave(0.68, 1 + phase);
      turn.y = 0.05 * wave(0.5, 0);
      turn.yaw += most.yaw * wave(0.47, 4);
    } else {
      turn.roll = most.roll * tame * wave(0.58, 3);
      turn.z = most.z * wave(0.44, phase);
      turn.yaw += most.yaw * wave(0.79, 1);
    }
    // Longe do meio da tela, a perspectiva jogaria a ponta de perto em cima da vizinha.
    turn.roll += (row.far || 0) * Math.sin(turn.yaw * Math.PI / 180) * 180 / Math.PI;
    return turn;
  }
  /* limit é a maior força, até a escolhida, em que a ponta da linha, no ponto mais perto da câmera, ainda cabe
     na tela. tame segura o quanto a linha inclina, para ela não cobrir a vizinha. half é
     metade da linha, room é metade da tela e size, a letra dela, em letras do palco. */
  function rowRoom(row, half, room, size, own, force) {
    const most = WAYS[wayOf(row)];
    // Com três linhas ou mais, a ponta de perto não pode crescer tanto: ela alcançaria a vizinha.
    const largest = force > FORCE && row.count > 2 ? 1.5 : 1.7;
    const reached = (force) => {
      const life = own * force / 13, angle = (force + most.yaw * life + 2.6) * Math.PI / 180;
      const near = DEPTH.view - half * Math.sin(angle) - most.z * life - DEPTH.front;
      return { life, angle, scale: near > 0 ? DEPTH.view / near : Infinity };
    };
    const fits = (force) => {
      const { life, angle, scale } = reached(force);
      return (half * Math.cos(angle) + most.x * life) * scale < room && scale < largest;
    };
    let limit = 0, high = force;
    for (let n = 0; n < 12; n++) { const middle = (limit + high) / 2; if (fits(middle)) limit = middle; else high = middle; }
    const { life, angle, scale } = reached(limit);
    const tilt = half / size * Math.sin((most.roll + most.pitch * Math.sin(angle)) * life * Math.PI / 180);
    // Com duas linhas, a ponta de perto de uma encontra sempre a de longe da outra.
    const free = (row.count > 2 ? 0.66 : 0.92) - 0.36 * scale - 0.008 * Math.max(0, limit - FORCE);
    return { limit, tame: tilt > 0 ? clamp(free / tilt, 0, 1) : 1 };
  }
  /* Separa as palavras nas linhas em que a frase quebrou. Cada palavra guarda a dela em
     row: o centro, o que cabe na tela (rowRoom) e far, o quanto ela passa de CALM, em
     distâncias da câmera. seed é o número da frase na letra. */
  function splitRows(words, seed, unit, room, own, force = FORCE) {
    const lines = [];
    let last = null;
    for (const word of words) {
      if (!last || Math.abs(word.y - last.y) > 0.3 * word.size) lines.push([]);
      lines[lines.length - 1].push(word);
      last = word;
    }
    return lines.map((line, i) => {
      const left = Math.min(...line.map((word) => word.x - word.width / 2)), right = Math.max(...line.map((word) => word.x + word.width / 2));
      const row = { i, count: lines.length, seed, x: (left + right) / 2, y: line[0].y };
      row.far = (row.y - clamp(row.y, -CALM * line[0].size, CALM * line[0].size)) / (DEPTH.view * unit);
      Object.assign(row, rowRoom(row, (right - left) / 2 / unit, room / unit, line[0].size / unit, own, force));
      for (const word of line) word.row = row;
      wordRoom(line, row, unit, own, force);
      return row;
    });
  }
  /* ── cada palavra do seu jeito ──
     A linha vira como antes, e cada palavra ainda balança em volta do próprio centro, no
     tempo dela. A que está sendo cantada se mexe mais, e as outras quase param. */
  const LIVE = { yaw: 8, pitch: 6, roll: 1.6, bob: 0.07 }; // com a força em FORCE: graus e tamanhos de letra
  const GAP = 0.34;
  // De 0 a 1: chega com a voz e some depois dela.
  const voicing = (word, time) => smooth((time - word.t + 0.3) / 0.6) * (1 - smooth((time - word.end) / 0.9));
  // Uma palavra comprida, longe do centro ou perto da vizinha gira menos, para não encostar nela.
  function wordRoom(line, row, unit, own, force) {
    const more = Math.max(1, force / FORCE); // wordTurn multiplica por isto
    const sorted = line.slice().sort((a, b) => a.x - b.x);
    const angle = (row.limit + WAYS[wayOf(row)].yaw * own * row.limit / 13) * Math.PI / 180;
    sorted.forEach((word, n) => {
      const half = word.width / 2 || 1, view = DEPTH.view * unit;
      const gaps = [sorted[n - 1], sorted[n + 1]].map((next) => (next ? Math.abs(next.x - word.x) - half - next.width / 2 : Infinity));
      const gap = clamp(Math.min(...gaps), 0, GAP * word.size);
      const far = Math.abs(word.x - row.x) + half;
      const scale = view / Math.max(view / 2, view - far * Math.sin(angle) - DEPTH.front * word.size);
      // O quanto a ponta anda na tela a cada radiano.
      const pull = half * (Math.sin(angle) + (Math.abs(row.x) + far) * scale / view);
      word.swing = Math.min(LIVE.yaw, 0.3 * gap / pull * 180 / Math.PI / more);
      word.tip = Math.min(LIVE.roll, 0.05 * word.size / half * 180 / Math.PI / more);
      word.beat = { pace: 0.6 + 0.3 * ((n + row.i * 3) * 0.618 % 1), from: n * 2.4 + row.i * 1.7 + row.seed };
    });
  }
  // A virada da palavra, já somada à da linha. bob é o sobe e desce. Sem loud, a letra não tem o tempo dela.
  function wordTurn(word, turn, t, force, loud = 0.5) {
    const { pace, from } = word.beat, live = force / FORCE * (0.4 + 0.6 * loud);
    return {
      yaw: turn.yaw + word.swing * live * Math.sin(t * pace + from),
      pitch: turn.pitch + LIVE.pitch * live * Math.sin(t * pace * 0.83 + from * 1.7),
      roll: turn.roll + word.tip * live * Math.sin(t * pace * 0.71 + from * 0.6),
      bob: LIVE.bob * live * word.size * Math.sin(t * pace * 1.13 + from * 1.3),
    };
  }
  // O centro da palavra depois de a linha virar.
  function aim(word, turn, unit) {
    const { x, y, far } = word.row, spot = rotate({ x: word.x - x, y: word.y - y }, turn);
    return { x: x + turn.x * word.size + spot.x, y: y + turn.y * word.size + spot.y - far * turn.z * unit, z: turn.z * unit + spot.z };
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

  /* A luz do desfecho numa letra: a onda sobe uma vez e depois só a luz passa. age é o
     tempo desde que acendeu, i é a letra e count é quantas são. */
  const sway = (x) => (1 - Math.cos(Math.PI * clamp(x, 0, 1))) / 2;
  // Uma luz que acende em rise, apaga em fall e volta a cada every segundos.
  function gleam(from, every = 6, rise = 1.02, fall = 2.1) {
    const p = from < 0 ? 0 : from % every;
    return p < rise ? sway(p / rise) : p < rise + fall ? 1 - sway((p - rise) / fall) : 0;
  }
  const hop = (from) => (from <= 0 || from >= 3.2 ? 0 : from < 1.28 ? sway(from / 1.28) : 1 - sway((from - 1.28) / 1.92));
  // Entre um clarão e outro, a letra fica um pouco apagada, com um resto de brilho.
  function shine(age, light, lift = 0) {
    const dim = sway(age / 2);
    return { alpha: 1 - 0.16 * dim * (1 - light), glow: 0.25 * dim + (1 - 0.25 * dim) * light, lift };
  }
  function finale(age, i, count) {
    if (age < 0) return null;
    const from = age - i * Math.min(70, 2400 / count) / 1000;
    return shine(age, gleam(from), hop(from));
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
  const joined = (text) => WHOLE.test(text);
  const lineFit = (text) => clamp(Math.sqrt(34 / Math.max(1, text.length)), 0.4, 1);

  function lengthText(seconds) {
    const s = Math.round(seconds);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  const offsetText = (s) => `${s > 0 ? '+' : s < 0 ? '−' : ''}${Math.abs(s).toFixed(2).replace('.', ',')} s`;

  return { MAX_LINES, MAX_CHARS, FIT, LEAD, cueRow, startOf, parse, rows, sung, swell, SETTLE, wordGlyphs, groupTimes, DEPTH, camera, lift, arrival, passing, entering, leaving, reach, rotate, rowTurn, voicing, wordTurn, splitRows, place, project, orient, arrange, complete, paced, fold, offText, activeRow, gapFill, guessSong, rank, sureMatch, songKey, springStep, rowDelay, lineCue, lineTiming, linePieces, joined, lineFit, finaleAt, finale, gleam, hop, shine, lengthText, offsetText };
});
