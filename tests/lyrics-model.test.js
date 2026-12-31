'use strict';
// As letras destes testes são inventadas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lyrics-model');

test('LRC: tempos, metadados, várias marcas na mesma linha e palavras marcadas', () => {
  const parsed = L.parse([
    '\uFEFF[ti:Canção de teste]', '[ar:Banda de teste]',
    '[00:10.50]<00:10.50>Primeira <00:11.00>linha', '[00:20.5][01:00.250]Refrão de mentira', '[00:30:75] Terceira', 'solta',
  ].join('\r\n'));
  assert.equal(parsed.synced, true);
  assert.deepEqual(parsed.lines, [
    { t: 10.5, text: 'Primeira linha', words: [{ t: 10.5, from: 0, to: 8 }, { t: 11, from: 9, to: 14 }] }, { t: 20.5, text: 'Refrão de mentira' },
    { t: 30.75, text: 'Terceira' }, { t: 60.25, text: 'Refrão de mentira' },
  ]);
});
test('LRC: offset positivo adianta a letra, e nada fica antes do zero', () => {
  const parsed = L.parse('[offset:+500]\n[00:00.20]Um\n[00:02.00]Dois');
  assert.deepEqual(parsed.lines.map((line) => line.t), [0, 1.5]);
});
test('LRC: duas linhas no mesmo tempo viram uma só, como letra e tradução', () => {
  assert.deepEqual(L.parse('[00:05.00]Olá\n[00:05.00]Hello').lines, [{ t: 5, text: 'Olá\nHello' }]);
});
test('texto sem tempo vira letra para rolar; texto vazio não vira letra', () => {
  const parsed = L.parse('Verso um\n\nVerso dois\n');
  assert.equal(parsed.synced, false);
  assert.deepEqual(parsed.lines.map((line) => line.text), ['Verso um', '', 'Verso dois']);
  assert.equal(L.parse('[ti:Só título]\n\n').lines.length, 0);
  assert.equal(L.parse('').lines.length, 0);
});
test('um tempo solto não apaga o resto do texto, e só etiquetas conhecidas somem', () => {
  const parsed = L.parse('[00:00.00]Título\nVerso um\n[Refrão: Fulano]\nVerso dois');
  assert.equal(parsed.synced, false);
  assert.deepEqual(parsed.lines.map((line) => line.text), ['Título', 'Verso um', '[Refrão: Fulano]', 'Verso dois']);
});
test('arquivo enorme é cortado em vez de travar a tela', () => {
  const parsed = L.parse(Array.from({ length: 9000 }, (_, i) => `[${Math.floor(i / 60)}:${i % 60}.00]${'a'.repeat(900)}`).join('\n'));
  assert.equal(parsed.lines.length, L.MAX_LINES);
  assert.equal(parsed.lines[0].text.length, L.MAX_CHARS);
});

const wordsOf = (lrc) => { const { text, words } = L.parse(lrc).lines[0]; return words && words.map(({ t, end, from, to }) => [text.slice(from, to), t, ...(end ? [end] : [])]); };
test('palavras: espaço de qualquer lado, sílabas, pausas e fim da voz', () => {
  assert.deepEqual(wordsOf('[00:01.00]<00:01.00>Um <00:01.50>dois'), [['Um', 1], ['dois', 1.5]]);
  assert.deepEqual(wordsOf('[00:01.00] <00:01.00> Um <00:01.50> dois  '), [['Um', 1], ['dois', 1.5]]);
  assert.deepEqual(wordsOf('[00:01.00]Um <00:01.50>do<00:01.80>is, sim'), [['Um', 1], ['do', 1.5], ['is, sim', 1.8]]);
  // Uma marca sem texto fecha a palavra anterior; a do fim fecha a linha.
  const line = L.parse('[00:01.00]<00:01.00>Um<00:01.20> <00:03.00>dois<00:03.400>').lines[0];
  assert.deepEqual([line.text, line.end, line.words.map((word) => word.end)], ['Um dois', 3.4, [1.2, 3.4]]);
  assert.deepEqual(L.parse('[00:01.00]Um dois<00:03.40>').lines, [{ t: 1, text: 'Um dois', end: 3.4 }]);
});
test('palavras: marcas que não servem deixam a linha comum', () => {
  assert.equal(wordsOf('[00:01.00]<00:01.00>Uma frase inteira'), undefined);
  assert.equal(wordsOf('[00:01.00]<00:02.00>Fora <00:01.00>de <00:03.00>ordem'), undefined);
  assert.equal(L.parse('[00:01.00]<00:02.00>Fora <00:01.00>de <00:03.00>ordem').lines[0].text, 'Fora de ordem');
  assert.deepEqual(wordsOf('[00:01.00]<00:01.00>Oi'), [['Oi', 1]]);
});
test('palavras: offset, refrão repetido e tradução na mesma linha', () => {
  assert.deepEqual(wordsOf('[offset:500]\n[00:02.00]<00:02.00>Um <00:02.50>dois<00:03.00>'), [['Um', 1.5], ['dois', 2, 2.5]]);
  const again = L.parse('[00:02.00][00:12.00]<00:02.00>Um <00:02.50>dois<00:03.00>').lines;
  assert.deepEqual(again.map((line) => [line.t, line.end, ...line.words.map((word) => word.t)]), [[2, 3, 2, 2.5], [12, 13, 12, 12.5]]);
  const both = L.parse('[00:02.00]<00:02.00>Um <00:02.50>dois\n[00:02.00]One two').lines;
  assert.deepEqual([both.length, both[0].text, both[0].words.length], [1, 'Um dois\nOne two', 2]);
});
test('palavras: a luz anda com a voz, sem tranco, e termina antes de a linha trocar', () => {
  const [row] = L.rows(L.parse('[00:01.00]<00:01.00>Um <00:01.50>dois <00:05.00>fim\n[00:06.00]Depois').lines);
  const [um, dois, fim] = row.words;
  assert.equal(um.end, 1.5);
  assert.ok(dois.end < 3, 'na pausa, a luz termina a palavra e espera');
  assert.ok(fim.end <= 5.7);
  let before = 0;
  for (let t = 0.9; t < 6; t += 1 / 60) {
    const lit = row.words.reduce((sum, word) => sum + L.sung(word, t), 0);
    assert.ok(lit >= before - 1e-9 && lit - before < 0.25, `salto em ${t}`);
    before = lit;
  }
  assert.ok(Math.abs(before - 3) < 1e-9);
  assert.equal(L.sung(um, 0.9), 0);
  assert.ok(Math.abs(L.sung(um, 1.25) - 0.5) < 1e-9);
  // Palavras coladas ou no mesmo instante também acendem.
  const tight = L.rows(L.parse('[00:01.00]<00:01.00>A <00:01.00>b\n[00:01.10]C').lines)[0].words;
  assert.ok(tight.every((word) => word.end > word.t && Number.isFinite(L.sung(word, 1.05))));
});
const spoken = (lrc) => { const [row] = L.rows(L.parse(lrc).lines); return row.words.map((word) => [row.text.slice(word.from, word.to), Boolean(word.held), Math.round((word.end - word.t) * 100) / 100]); };
test('palavra prolongada: conta o tempo por letra, e não só a duração', () => {
  // A última vale pelo fim marcado; no meio, pela palavra seguinte.
  assert.deepEqual(spoken('[00:01.00]<00:01.00>Uma <00:01.40>aurora<00:03.40>').map(([, held]) => held), [false, true]);
  assert.deepEqual(spoken('[00:01.00]<00:01.00>Vem <00:02.60>comigo<00:03.10>'), [['Vem', true, 1.6], ['comigo', false, 0.5]]);
  assert.equal(spoken('[00:01.00]<00:01.00>Um <00:01.40>extraordinariamente<00:03.10>')[1][1], false, 'comprida, mas cantada no ritmo');
  assert.equal(spoken('[00:01.00]<00:01.00>Um <00:01.40>dia<00:02.10>')[1][1], false);
  // Vírgula antes do silêncio, silêncio longo e várias palavras numa marca não são voz sustentada.
  for (const lrc of ['Vem, <00:03.00>sim<00:03.20>', 'Vem <00:05.00>sim<00:05.20>', 'Vem para ca <00:03.40>sim<00:03.60>']) assert.equal(spoken(`[00:01.00]<00:01.00>${lrc}`)[0][1], false, lrc);
  // Sem um tempo marcado, o fim da palavra é só um palpite e não prova nada.
  for (const lrc of ['Hey... <00:09.00>dia<00:09.20>', '(oh!) <00:09.00>dia<00:09.20>', 'Sim <00:01.40>ah...']) assert.ok(spoken(`[00:01.00]<00:01.00>${lrc}`).every(([, held]) => !held), lrc);
  // O mesmo tempo dá a mesma resposta em qualquer ponto da música.
  for (const at of [1, 10, 33, 61, 125]) assert.equal(L.rows([{ t: at, text: 'dia', words: [{ t: at, end: at + 1.1, from: 0, to: 3 }] }]).at(-1).words[0].held, true, String(at));
  for (let i = 100; i < 6000; i += 7) {
    const at = i / 100;
    assert.equal(L.rows([{ t: at, text: 'Vem sim', words: [{ t: at, from: 0, to: 3 }, { t: (i + 250) / 100, from: 4, to: 7 }] }]).at(-1).words[0].held, true, String(at));
  }
  // O apóstrofo faz parte da palavra; em japonês, chinês e coreano cada sinal já é uma sílaba.
  assert.equal(spoken("[00:01.00]<00:01.00>dançan' <00:03.40>ali<00:03.80>")[0][1], true);
  assert.deepEqual(['夜の坂道を<00:02.20>', '夜<00:02.20>', '산길에서<00:02.30>'].map((text) => spoken(`[00:01.00]<00:01.00>${text}`)[0][1]), [false, true, false]);
  // O fim da linha às vezes inclui silêncio: a luz e o efeito não esperam por ele.
  const [, held, lasts] = spoken('[00:01.00]<00:01.00>Uma <00:01.40>aurora<00:09.40>')[1];
  assert.ok(held && lasts <= 4);
});
test('palavra prolongada: cada letra sobe quando a luz chega e volta sem tranco', () => {
  for (const lasts of [1.1, 1.6, 2.4, 4]) {
    const word = { t: 10, end: 10 + lasts, held: true };
    const tops = [];
    for (const at of [0, 0.4, 0.8]) {
      let top = [0, 0], before = 0, speed = 0;
      for (let t = 9; t < word.end + 1; t += 1 / 60) {
        const up = L.swell(word, at, t);
        assert.ok(up >= 0 && up <= 1);
        assert.ok(Math.abs(up - before) < 0.09, `salto de ${up - before} em ${t} (${lasts})`);
        assert.ok(Math.abs(up - before - speed) < 0.02, `tranco em ${t} (${lasts})`);
        speed = up - before;
        before = up;
        if (up > top[0]) top = [up, t];
      }
      assert.ok(top[0] > 0.4, `${lasts} ${at}: ${top[0]}`);
      assert.equal(before, 0, 'no fim, a letra está no lugar');
      assert.equal(L.swell(word, at, word.end + L.SETTLE), 0);
      tops.push(top[1]);
    }
    assert.ok(tops[0] < tops[1] && tops[1] < tops[2], 'uma letra depois da outra');
  }
  assert.equal(L.swell({ t: 10, end: 12 }, 0, 11), 0, 'palavra comum não se mexe');
});
test('palavras: cada letra sabe a palavra dela, em qualquer escrita', () => {
  const glyphsOf = (lrc, part = 0) => {
    const [row] = L.rows(L.parse(lrc).lines);
    const parts = row.text.split('\n');
    const start = parts.slice(0, part).reduce((sum, text) => sum + text.length + 1, 0);
    const { groups } = L.linePieces(parts[part]);
    return L.wordGlyphs(groups, row.words, start).map(({ t, end, glyphs }) => { assert.ok(end > t); return [t, glyphs.map((i) => groups.flat()[i]).join('')]; });
  };
  assert.deepEqual(glyphsOf('[00:01.00]<00:01.00>Oi <00:02.00>vo<00:02.50>cê'), [[1, 'Oi'], [2, 'vo'], [2.5, 'cê']]);
  assert.deepEqual(glyphsOf('[00:01.00]<00:01.00>夜は<00:02.00>明るい'), [[1, '夜は'], [2, '明るい']]);
  assert.deepEqual(glyphsOf('[00:01.00]<00:01.00>لي<00:01.50>لة <00:02.00>صافية'), [[1, 'ليلة'], [2, 'صافية']]);
  assert.deepEqual(glyphsOf('[00:01.00]<00:01.00>Um <00:02.00>dois\n[00:01.00]One two', 1), []);
});
test('palavras: o fim da linha abre o respiro na hora certa', () => {
  const rows = L.rows(L.parse('[00:01.00]<00:01.00>Um <00:01.50>dois<00:02.00>\n[00:09.00]<00:09.00>Mais <00:09.50>um<00:10.20>').lines);
  assert.deepEqual(rows.map(({ gap, t, end }) => [Boolean(gap), t, end]), [[false, 1, 2.5], [true, 2.5, 9], [false, 9, Infinity]]);
  assert.equal(rows[2].voiced, 10.2);
  assert.equal(L.finaleAt(rows, 60), 10.2);
  assert.equal(L.finaleAt(rows, 10), 9, 'a luz do desfecho cabe antes do fim da música');
  // Um fim de linha errado no banco não tira a frase da tela antes de ela ser cantada.
  const early = L.rows(L.parse('[00:01.00]<00:01.00>Uma <00:02.00>frase <00:03.00>inteira<00:01.10>\n[00:12.00]Outra').lines);
  assert.ok(early[0].end > early[0].words[2].end && early[0].words[2].end > 3.4);
  assert.ok(L.rows(L.parse('[00:01.00]Texto comum da linha<00:01.05>\n[00:12.00]Outra').lines)[0].end >= 2);
});
test('palavras: a última usa quase todo o tempo dela, mesmo curta', () => {
  const [row] = L.rows(L.parse('[00:01.00]<00:01.00>Uma <00:02.00>vez<00:02.33>\n[00:02.33]Outra').lines);
  const { t, end } = row.words[1];
  assert.ok(end - t > 0.2 && end < 2.33);
});
test('palavras: a linha só sai com a última palavra quase acesa, em qualquer velocidade', () => {
  for (const [lrc, least] of [
    ['[00:10.00]<00:10.00>Um <00:11.00>dois <00:12.00>tres<00:12.40>\n[00:12.40]Outra', 0.75],
    ['[00:10.00]<00:10.00>Um <00:11.00>dois <00:12.00>tres<00:13.50>\n[00:14.00]Outra', 0.99],
  ]) for (const rate of [0.5, 1, 1.5, 2]) {
    const rows = L.rows(L.parse(lrc).lines).slice(1); // sem o respiro da introdução
    let heard = 10;
    while (!L.lineCue(rows, heard + L.LEAD * rate, rate).out) heard += 0.002;
    assert.ok(L.sung(rows[0].words[2], heard) >= least, `${rate}: ${L.sung(rows[0].words[2], heard)}`);
    // O vídeo usa startOf para o mesmo instante.
    assert.equal(L.cueRow(rows, L.startOf(rows, 1, rate) + 0.001, rate), 1);
    while (L.cueRow(rows, heard + L.LEAD * rate, rate) === 0) heard += 0.002;
    assert.ok(heard <= rows[1].t + 0.004, 'a próxima não atrasa');
  }
  // Sem palavras, a troca continua adiantada como sempre.
  const plain = L.rows(L.parse('[00:01.00]Um\n[00:05.00]Dois').lines);
  assert.deepEqual([4.99, 5].map((t) => L.cueRow(plain, t, 2)), [0, 1]);
});
test('palavras: o desfecho espera a frase, mesmo com uma linha vazia antes', () => {
  const rows = L.rows(L.parse('[00:01.00]<00:01.00>Um <00:02.00>coração\n[00:02.40]').lines);
  assert.ok(L.finaleAt(rows, 60) >= rows[0].words[1].end);
});
test('muitos tempos numa linha só não travam a leitura', () => {
  const start = performance.now();
  assert.ok(L.parse(`${'[0:0]'.repeat(20000)}${'<0:0>a '.repeat(15000)}`).lines.length >= 1);
  assert.ok(performance.now() - start < 1000);
});
test('palavras: duas vozes no mesmo tempo acendem cada uma no seu ritmo', () => {
  const [row] = L.rows(L.parse('[00:01.00]<00:01.00>Um <00:02.00>dois\n[00:01.00]<00:01.00>One <00:02.00>two\n[00:06.00]Depois').lines);
  assert.deepEqual(row.words.map(({ t, end }) => end - t > 0.6), [true, true, true, true]);
});
test('palavras: num refrão, as marcas valem para o tempo de onde saíram', () => {
  const lines = L.parse('[01:12.00][00:12.00]<00:12.00>Um <00:13.00>dois<00:14.00>').lines;
  assert.deepEqual(lines.map((line) => [line.t, line.end, ...line.words.map((word) => word.t)]), [[12, 14, 12, 13], [72, 74, 72, 73]]);
});
test('uma linha enorme de marcas não trava a leitura', () => {
  const start = performance.now();
  const [line] = L.parse(`[00:01.00]${'<00:01.00>abc de '.repeat(60000)}`).lines;
  assert.ok(performance.now() - start < 1000 && line.text.length <= L.MAX_CHARS);
});

const rowsOf = (lrc) => L.rows(L.parse(lrc).lines);
test('intervalos: na introdução, depois de uma linha vazia e num silêncio longo', () => {
  assert.deepEqual(rowsOf('[00:08.00]Um\n[00:11.00]\n[00:20.00]Dois').map(({ gap, t, end }) => [Boolean(gap), t, end]),
    [[true, 0, 8], [false, 8, 11], [true, 11, 20], [false, 20, Infinity]]);
  const long = rowsOf('[00:01.00]Curta\n[00:31.00]Depois');
  assert.equal(long.length, 3);
  assert.ok(long[1].gap && long[1].t > 2 && long[1].t < 9 && long[1].end === 31);
});
test('pausas curtas não abrem intervalo e a linha segue acesa', () => {
  const rows = rowsOf('[00:01.00]Um\n[00:03.00]\n[00:05.00]Dois\n[00:12.00]Três');
  assert.deepEqual(rows.map((row) => [Boolean(row.gap), row.t, row.end]), [[false, 1, 5], [false, 5, 12], [false, 12, Infinity]]);
});
test('linha atual em cada instante, também ao voltar', () => {
  const rows = rowsOf('[00:02.00]Um\n[00:05.00]Dois\n[00:09.00]Três');
  assert.deepEqual([0, 1.99, 2, 4.9, 5, 100, 3].map((t) => L.activeRow(rows, t)), [-1, -1, 0, 0, 1, 2, 0]);
  assert.equal(L.activeRow([], 3), -1);
});
test('os três pontos se enchem um depois do outro', () => {
  const gap = { gap: true, t: 10, end: 22 };
  assert.deepEqual(L.gapFill(gap, 10), [0, 0, 0]);
  assert.deepEqual(L.gapFill(gap, 16), [1, 0.5, 0]);
  assert.deepEqual(L.gapFill(gap, 22), [1, 1, 1]);
  assert.deepEqual(L.gapFill(gap, 2), [0, 0, 0]);
});

const guess = (title, byline) => { const { title: t, artist } = L.guessSong({ title, byline }); return [t, artist]; };
test('título de vídeo vira título e artista', () => {
  assert.deepEqual(guess('Banda X - Noite Clara (Official Video) [HD]', 'BandaXVEVO'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara', 'Banda X - Topic'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara (Clipe Oficial)', 'Banda X'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Banda X – Noite Clara (feat. Fulano) | Lyrics', ''), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara - Banda X', 'Banda X'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('03. Banda X - Noite Clara.mp3', ''), ['Noite Clara', 'Banda X']);
});
test('parênteses que fazem parte do nome ficam', () => {
  assert.deepEqual(guess('Banda X - Noite (Parte II)', ''), ['Noite (Parte II)', 'Banda X']);
  assert.deepEqual(guess('Noite (Ao Vivo)', 'Banda X'), ['Noite (Ao Vivo)', 'Banda X']);
  assert.deepEqual(guess('1999', 'Banda X'), ['1999', 'Banda X']);
  assert.deepEqual(guess('(Official Video)', ''), ['(Official Video)', '']);
});

test('versão no fim do título não vira o nome da música', () => {
  assert.deepEqual(guess('Noite Clara - Remastered 2011', 'Banda X - Topic'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara - 2011 Remaster', 'Banda X'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara - Ao Vivo', 'Banda X - Topic'), ['Noite Clara - Ao Vivo', 'Banda X']);
  assert.deepEqual(guess('Banda X - Noite Clara - Live at Praça', ''), ['Noite Clara - Live at Praça', 'Banda X']);
  assert.deepEqual(guess('Banda X - Live para sempre', ''), ['Live para sempre', 'Banda X']);
  assert.deepEqual(guess('Dia - Noite', 'Banda X - Topic'), ['Dia - Noite', 'Banda X']);
  assert.deepEqual(guess('Banda X - Noite Clara', 'Banda X - Topic'), ['Noite Clara', 'Banda X']);
});
test('barra vertical: sai o ruído, fica o nome', () => {
  assert.deepEqual(guess('Banda X | Noite Clara', ''), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara | Banda X', 'Banda X'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Noite Clara | Official Video', 'Banda X'), ['Noite Clara', 'Banda X']);
  assert.deepEqual(guess('Banda X - Noite Clara | Disco de Teste', ''), ['Noite Clara', 'Banda X']);
});
test('parte numerada e tema de jogo não são ruído', () => {
  assert.deepEqual(guess('Noite (Part. 2)', 'Banda X'), ['Noite (Part. 2)', 'Banda X']);
  assert.deepEqual(guess('Noite (Video Game Theme)', 'Banda X'), ['Noite (Video Game Theme)', 'Banda X']);
  assert.deepEqual(guess('Audio Noturno', 'Banda X'), ['Audio Noturno', 'Banda X']);
  assert.deepEqual(guess('Noite (part. Fulano)', 'Banda X'), ['Noite', 'Banda X']);
});

const found = (over) => ({ id: 1, title: 'Noite Clara', artist: 'Banda X', album: '', duration: 200, synced: '[00:01.00]a', plain: 'a', ...over });
test('resultados: com tempo e duração parecida vêm primeiro', () => {
  const list = [
    found({ id: 1, synced: '' }), found({ id: 2, duration: 260 }), found({ id: 3, duration: 201 }), found({ id: 4, artist: 'Outra', duration: 200 }),
  ];
  assert.deepEqual(L.rank(list, { title: 'noite clara', artist: 'banda x', duration: 200 }).map((r) => r.id), [3, 4, 2, 1]);
});
test('resultados: o tempo por palavra desempata, e a duração pesa mais', () => {
  const list = [found({ id: 1 }), found({ id: 2, words: true, duration: 201 }), found({ id: 3, words: true, duration: 209 })];
  assert.deepEqual(L.rank(list, { title: 'Noite Clara', artist: 'Banda X', duration: 200 }).map((r) => r.id), [2, 1, 3]);
});
test('resultados: cópias viram uma e as que combinam ficam separadas', () => {
  const song = { title: 'Noite Clara', artist: 'Banda X', duration: 200 };
  const timed = '[00:01.00]Um verso\n[00:05.00]Outro';
  const { best, others } = L.arrange([
    found({ id: 1, synced: timed }), found({ id: 2, synced: timed.replace('Um verso', 'um  verso!'), album: 'Coletânea', duration: 201 }),
    found({ id: 3, synced: timed.replace('05.00', '07.00') }), found({ id: 4, synced: timed, duration: 260 }), found({ id: 5, synced: '', plain: 'Um verso\nOutro' }),
    found({ id: 6, synced: '[00:01.00]', plain: '' }), found({ id: 7, synced: timed, duration: 0 }),
  ], song);
  assert.deepEqual(best.map((item) => [item.result.id, item.kind, item.first]), [[1, 'lines', 'Um verso'], [3, 'lines', 'Um verso']]);
  assert.deepEqual(others.map((item) => [item.result.id, item.kind, item.off]), [[7, 'lines', null], [4, 'lines', 60], [5, 'text', 0]]);
  const named = L.arrange([found({ title: 'Banda X - Noite Clara (Official Video)', album: 'Noite Clara' }), found({ title: 'Noite Clara (Ao Vivo)', album: 'Turnê', synced: timed })], song).best;
  assert.deepEqual(named.map((item) => [item.title, item.album]), [['Noite Clara', ''], ['Noite Clara (Ao Vivo)', 'Turnê']]);
  assert.deepEqual([0, -1, 2, -45, 65, null].map(L.offText), ['Mesma duração', 'Mesma duração', '2 s mais longa', '45 s mais curta', '1:05 mais longa', '']);
});
test('resultados: tempos diferentes no meio não são cópia, e fica a que combina', () => {
  const song = { title: 'Noite Clara', artist: 'Banda X', duration: 200 };
  const timed = '[00:01.00]Um\n[00:30.00]Dois\n[01:20.00]Três';
  const ids = (items) => items.map((item) => item.result.id);
  assert.deepEqual(ids(L.arrange([found({ id: 1, synced: timed }), found({ id: 2, synced: timed.replace('00:30', '00:12') })], song).best), [1, 2]);
  const near = L.arrange([found({ id: 1, synced: timed, duration: 204 }), found({ id: 2, title: 'Noite Clara (Ao Vivo)', synced: timed, duration: 202.9 })], song);
  assert.deepEqual([ids(near.best), ids(near.others)], [[2], []]);
});
test('resultados: a letra sem tempo por palavra usa os tempos de outra cópia', () => {
  const song = { title: 'Noite Clara', artist: 'Banda X', duration: 200 };
  const lent = '[00:03.00]<00:03.00>Voce <00:03.40>vai <00:03.90>cantar<00:04.60>\n[00:07.00]<00:07.00>até <00:07.50>amanhã<00:08.30>\n[00:11.00]<00:11.00>Voce <00:11.30>vai <00:11.60>cantar<00:12.20>\n[00:15.00]<00:15.00>fim <00:15.00>de <00:15.00>tarde';
  const plain = '[00:01.10]Você vai cantar,\n[00:01.10]you will sing\n[00:04.90]Até amanhã\n[00:09.00]Você vai cantar!\n[00:13.00]Fim de tarde';
  const [done] = L.complete([found({ id: 1, synced: plain }), found({ id: 2, synced: lent, words: true, duration: 208 })]);
  assert.equal(done.words, true);
  const { lines } = L.parse(done.synced);
  // Fica a escrita da letra escolhida, e a tradução continua sem marca.
  assert.deepEqual(lines.map((line) => line.text), ['Você vai cantar,\nyou will sing', 'Até amanhã', 'Você vai cantar!', 'Fim de tarde']);
  assert.deepEqual(lines[0].words.map((word) => [word.t, lines[0].text.slice(word.from, word.to)]), [[1, 'Você'], [1.4, 'vai'], [1.9, 'cantar,']]);
  assert.equal(lines[0].words[2].end, 2.6);
  // O refrão pega os tempos da vez certa, e marcas no mesmo instante não servem.
  assert.deepEqual(lines[2].words.map((word) => word.t), [9, 9.3, 9.6]);
  assert.equal(lines[3].words, undefined);
  assert.equal(lines[3].t, 13);
  const { best } = L.arrange([found({ id: 1, synced: plain }), found({ id: 2, synced: lent, words: true, duration: 208 })], song);
  assert.deepEqual(best.map((item) => [item.result.id, item.kind]), [[1, 'words']]);
});
test('resultados: pontuação, fim do verso e tradução sobrevivem ao empréstimo', () => {
  const lent = '[00:10.00]<00:10.00>love <00:14.00>yeah <00:15.00>cause <00:18.00>you<00:19.00>\n[00:10.00]amor\n[00:20.00]<00:20.00>hello <00:21.00>there\n[00:20.00]olá\n[00:25.00]<00:25.00>good <00:26.00>night';
  const plain = "[00:10.00]love (yeah) 'cause you\n[00:20.00]hello there\n[00:25.00]good night\n[00:30.00]na na<00:36.00>";
  const { lines } = L.parse(L.complete([found({ synced: plain }), found({ id: 2, synced: lent, words: true })])[0].synced);
  assert.deepEqual(lines[0].words.map((word) => [word.t, lines[0].text.slice(word.from, word.to)]), [[10, 'love'], [14, '(yeah)'], [15, "'cause"], [18, 'you']]);
  assert.deepEqual(lines[1].words.map((word) => word.t), [20, 21]);
  // Um sinal com tempo próprio não toma o tempo da palavra, e o fim que só a letra escolhida tem continua.
  const other = L.parse(L.complete([found({ synced: '[00:01.00]Rock & roll\n[00:04.00]um dois\n[00:07.00]três quatro<00:12.00>' }), found({ id: 2, words: true, synced: '[00:01.00]<00:01.00>rock <00:01.50>& <00:01.90>roll\n[00:04.00]<00:04.00>um <00:04.50>dois\n[00:07.00]<00:07.00>três <00:07.50>quatro' })])[0].synced).lines;
  assert.deepEqual(other[0].words.map((word) => [word.t, other[0].text.slice(word.from, word.to)]), [[1, 'Rock &'], [1.9, 'roll']]);
  assert.equal(other[2].end, 12);
  assert.equal(lines[3].end, 36);
  assert.equal(lines[3].words, undefined);
});
test('resultados: letra diferente ou com tempos que não batem fica como veio', () => {
  const lent = '[00:03.00]<00:03.00>um <00:03.40>verso\n[00:07.00]<00:07.00>outro <00:07.50>verso\n[00:20.00]<00:20.00>mais <00:20.50>um';
  for (const synced of ['[00:01.00]nada\n[00:05.00]igual\n[00:09.00]aqui', '[00:01.00]um verso\n[00:09.00]outro verso\n[00:16.00]mais um', '']) {
    const list = [found({ id: 1, synced }), found({ id: 2, synced: lent, words: true })];
    assert.equal(L.complete(list)[0], list[0]);
  }
  const alone = [found({ id: 1 })];
  assert.equal(L.complete(alone), alone);
});
test('nomes trocados no título do vídeo voltam para o lugar', () => {
  const song = { title: 'Banda X', artist: 'Noite Clara', duration: 200 };
  assert.deepEqual(L.orient([found({}), found({ title: 'Outra' })], song), { title: 'Noite Clara', artist: 'Banda X', duration: 200 });
  assert.equal(L.orient([found({}), found({ title: 'Banda X', artist: 'Noite Clara' })], song), song);
  assert.equal(L.orient([found({ title: 'Nada', artist: 'Ninguém' })], song), song);
  assert.equal(L.orient([], { title: 'Banda X', artist: '', duration: 1 }).title, 'Banda X');
});
test('só escolhe sozinho quando nome, artista, tempo e duração batem', () => {
  const song = { title: 'Noite clara', artist: 'BANDA X', duration: 200 };
  assert.equal(L.sureMatch(found({ duration: 202 }), song), true);
  assert.equal(L.sureMatch(found({ duration: 215 }), song), false);
  assert.equal(L.sureMatch(found({ synced: '' }), song), false);
  assert.equal(L.sureMatch(found({ artist: 'Cover Y' }), song), false);
  assert.equal(L.sureMatch(found({ title: 'Outra coisa' }), song), false);
  assert.equal(L.sureMatch(found({ title: 'Noite Clara e Fria' }), song), false);
  assert.equal(L.sureMatch(found({ artist: 'Banda X, Fulano' }), song), true);
  assert.equal(L.sureMatch(found({ artist: 'Banda Xisto' }), song), false);
  assert.equal(L.sureMatch(undefined, song), false);
});
test('a chave da música aguenta duração quase igual e muda com o nome', () => {
  assert.equal(L.songKey({ name: 'A.mp3', duration: 200.1 }), L.songKey({ name: 'A.mp3', duration: 200.3 }));
  assert.notEqual(L.songKey({ name: 'A.mp3', duration: 200 }), L.songKey({ name: 'B.mp3', duration: 200 }));
});

test('mola: sem passar do ponto, igual em qualquer taxa de quadros', () => {
  const run = (fps, seconds) => {
    let s = { d: 100, v: 0 }, low = 100;
    for (let i = 0; i < Math.round(seconds * fps); i++) { s = L.springStep(s.d, s.v, 1 / fps); low = Math.min(low, s.d); }
    return { ...s, low };
  };
  assert.ok(run(60, 2).low >= 0);
  assert.ok(Math.abs(run(60, 0.2).d - run(30, 0.2).d) < 1e-6);
  // Medido no vídeo de referência: 10% a 90% do caminho em cerca de 0,28 s.
  const at = (share) => { let s = { d: 1, v: 0 }, t = 0; while (1 - s.d < share) { s = L.springStep(s.d, s.v, 0.001); t += 0.001; } return t; };
  const rise = at(0.9) - at(0.1);
  assert.ok(rise > 0.25 && rise < 0.32, String(rise));
});
test('cascata: a linha que sai anda primeiro e as de baixo esperam a vez', () => {
  const delays = [2, 3, 4, 5, 6].map((row) => L.rowDelay(row, 4));
  assert.equal(delays[0], delays[1]);
  assert.ok(delays[1] < delays[2] && delays[2] < delays[3] && delays[3] < delays[4]);
  assert.equal(L.rowDelay(400, 4), L.rowDelay(300, 4));
});
test('uma linha só: sai um pouco antes da próxima, no tempo de quem ouve', () => {
  const rows = rowsOf('[00:02.00]Primeira frase\n[00:06.00]Segunda frase\n[00:06.40]Oi\n[00:09.00]Fim');
  const at = (time, rate = 1) => { const { row, out } = L.lineCue(rows, time, rate); return [row, out]; };
  assert.deepEqual(at(0), [-1, false]);
  assert.deepEqual(at(2), [0, false]);
  assert.deepEqual(at(5.5), [0, false]);
  assert.deepEqual(at(5.8), [0, true]);
  assert.deepEqual(at(5.5, 2), [0, true]);      // em dobro, meio segundo de letra passa em 0,25 s
  assert.deepEqual(at(6.1), [1, false]);        // linha curta fica quase até o fim
  assert.deepEqual(at(6.35), [1, true]);
  assert.deepEqual(at(500), [3, false]);        // a última não some
});
test('uma linha só: entrar, assentar e sair cabem na linha, em qualquer velocidade', () => {
  const rows = rowsOf('[00:02.00]Primeira frase\n[00:04.00]Segunda frase\n[00:04.30]Oi');
  for (const [row, span] of [[0, 2000], [1, 300]]) for (const rate of [0.5, 1, 2, 4]) {
    const { enter, stretch, leave } = L.lineTiming(rows, row, rate);
    assert.ok(enter + 235 * stretch + leave <= span / rate, `${row} ${rate}`);
  }
  assert.deepEqual(L.lineTiming(rows, 2, 1), { enter: 1800, stretch: 2, leave: 0, exit: 0, arrive: 1100 });
});
test('uma linha só: as peças da animação respeitam cada escrita', () => {
  const joined = (text) => L.linePieces(text).groups.map((group) => group.join(''));
  assert.deepEqual(L.linePieces('Oi você'), { groups: [['O', 'i', ' '], ['v', 'o', 'c', 'ê']], tight: false });
  // Acento solto e emoji composto não se separam da base.
  assert.deepEqual(L.linePieces('e\u0301 👩‍🎤').groups, [['e\u0301', ' '], ['👩‍🎤']]);
  // Japonês e chinês quebram em qualquer letra.
  assert.deepEqual(L.linePieces('夜は明るい'), { groups: [['夜'], ['は'], ['明'], ['る'], ['い']], tight: true });
  // Árabe, hebraico e devanágari entram por palavra: as letras se ligam ou correm para a esquerda.
  assert.deepEqual(L.linePieces('ليلة صافية').groups, [['ليلة', ' '], ['صافية']]);
  assert.deepEqual(L.linePieces('לילה בהיר').groups, [['לילה', ' '], ['בהיר']]);
  for (const text of ['Uma frase  qualquer', 'ليلة 2', '夜 clara']) assert.equal(joined(text).join(''), text.replace(/\s+/g, ' '));
});
test('desfecho: a última linha acende quando a voz termina', () => {
  const at = (lrc, duration, rate = 1) => L.finaleAt(rowsOf(lrc), duration, rate);
  // A linha vazia do LRC diz onde a voz termina; sem ela, vale o tempo estimado de canto.
  assert.equal(at('[00:02.00]Um\n[01:00.00]Fim\n[01:05.00]', 200), 65);
  assert.equal(at('[00:02.00]Um\n[01:00.00]Fim', 200), 62.5);
  // Perto do fim da música, acende antes, para dar tempo de ver.
  assert.equal(at('[01:00.00]Fim\n[01:05.00]', 66), 62);
  assert.equal(at('[01:00.00]Fim\n[01:05.00]', 66, 0.5), 64);
  assert.equal(at('[01:00.00]Fim\n[01:05.00]', 61), 60);
  // Sem duração conhecida, só a voz conta. Sem linhas, não há desfecho.
  for (const unknown of [0, NaN, Infinity]) assert.equal(at('[01:00.00]Fim\n[01:05.00]', unknown), 65);
  assert.equal(L.finaleAt([], 100, 1), Infinity);
});
test('uma linha só: texto comprido diminui', () => {
  const sizes = ['Oi', 'a'.repeat(60), 'a'.repeat(120), 'a'.repeat(400)].map(L.lineFit);
  assert.equal(sizes[0], 1);
  assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2] && sizes[2] > sizes[3] && sizes[3] >= 0.4);
});
test('duração arredonda minutos e segundos juntos', () => {
  assert.deepEqual([119.7, 59.4, 200, 0].map(L.lengthText), ['2:00', '0:59', '3:20', '0:00']);
});
test('ajuste escrito em português', () => {
  assert.deepEqual([0, 0.25, -1.5].map(L.offsetText), ['0,00 s', '+0,25 s', '−1,50 s']);
});

/* ── profundidade ── */
test('câmera: anda pouco, devagar e sem saltos', () => {
  let last = L.camera(0), fast = 0;
  for (let t = 0; t < 120; t += 1 / 60) {
    const now = L.camera(t);
    assert.ok(Math.abs(now.yaw) < 7.5 && Math.abs(now.pitch) < 2);
    fast = Math.max(fast, Math.abs(now.yaw - last.yaw) * 60);
    last = now;
  }
  assert.ok(fast < 4, `${fast} graus por segundo`);
});
test('profundidade: a palavra vem para a frente aos poucos e fica lá', () => {
  for (const word of [{ t: 5, end: 5.1 }, { t: 5, end: 8 }]) {
    let last = 0;
    for (let time = 4; time < 10; time += 1 / 60) {
      const now = L.lift(word, time);
      assert.ok(now >= last && now - last < 0.05);
      last = now;
    }
    assert.deepEqual([L.lift(word, 4.8), last], [0, 1]);
  }
});
const still = { up: 1, come: 1, deep: 0, line: 0, push: 0, dim: 0 };
const wordAt = (x, width, size = 100) => ({ x, y: 0, width, size, timed: true, front: L.reach(size, width, 100) });
const straight = { yaw: 0, pitch: 0 };
// A palavra na tela: centro e metade da largura.
function drawn(word, pose, lean = straight) {
  const to = L.place(word, pose, 100, lean);
  const { x, scale } = L.project({ x: word.x + to.x, y: word.y + to.y, z: to.z }, lean, 100 * L.DEPTH.view);
  return { x, half: word.width / 2 * scale, scale };
}
test('profundidade: a palavra cantada cresce em volta do próprio centro, sem encostar na vizinha', () => {
  for (const [x, width, size] of [[400, 80, 100], [-300, 700, 100], [0, 1200, 100], [500, 150, 45]]) {
    const word = wordAt(x, width, size);
    const from = drawn(word, { ...still, up: 0 }), to = drawn(word, still);
    assert.ok(Math.abs(from.x - x) < 1e-9 && Math.abs(to.x - x) < 1e-9);
    assert.ok(to.scale > from.scale && to.half - width / 2 < 0.09 * size);
  }
});
test('profundidade: na chegada nenhuma palavra passa por cima da outra nem corre', () => {
  const cases = [[1100, 1800], [1100, 700], [500, 250], [200, 100], [100, 50]].flatMap((times) => [100, 40].flatMap((size) => [0, 7.4, -7.4].map((yaw) => [...times, size, yaw])));
  for (const [ms, took, size, yaw] of cases) {
    const lean = { yaw, pitch: yaw / 5 };
    const words = [2.6, 1.2, 0.6, 3, 1.5].map((em) => ({ width: em * size }));
    let x = -(8.9 + 0.34 * 4) * size / 2;
    for (const word of words) { Object.assign(word, wordAt(x + word.width / 2, word.width, size)); x += word.width + 0.34 * size; }
    let last = null;
    for (let age = 0; age <= took + ms + 50; age += 1000 / 60) {
      const now = words.map((word, i) => drawn(word, { ...still, up: 0, ...L.entering(age, took * i / words.length, ms) }, lean));
      now.forEach((word, i) => {
        if (i) assert.ok(word.x - word.half > now[i - 1].x + now[i - 1].half, `${ms} ${size} ${yaw} ${age} ${i}`);
        if (last) assert.ok(word.scale >= last[i].scale - 2e-3 && word.scale - last[i].scale < 0.035, `${ms} ${word.scale - last[i].scale}`);
      });
      last = now;
    }
    if (!yaw) last.forEach((word, i) => assert.ok(Math.abs(word.x - words[i].x) < 1e-6));
  }
});
test('profundidade: a saída vem para a câmera, não a atravessa e apaga a sombra aos poucos', () => {
  for (const ms of [160, 340, 560]) {
    let last = { push: 0, dim: 0 };
    for (let age = 0; age <= ms + 20; age += 1000 / 60) {
      const now = L.leaving(age, ms);
      assert.ok(now.push >= last.push && now.dim >= last.dim && now.push - last.push < 0.35 && now.dim - last.dim < 0.25);
      last = now;
    }
    assert.ok(last.dim === 1 && last.push > 0.5 && last.push + L.DEPTH.front < L.DEPTH.view / 2);
  }
  const { z, shade } = L.place(wordAt(0, 100), { ...still, push: 1 }, 100, straight);
  assert.ok(z > 100 && shade.z < 0 && shade.alpha > 0.4);
  assert.equal(L.place(wordAt(0, 100), { ...still, dim: 1.2 }, 100, straight).shade.alpha, 0);
  assert.equal(L.place(wordAt(0, 100), { ...still, up: 0 }, 100, straight).shade.alpha, 0);
});
/* ── cada linha do seu jeito ── */
// Uma frase com linhas destas larguras, em tamanhos de letra, com as palavras de cada uma.
function phraseOf(lines, { size = 100, room = 800, own = 1, seed = 0, force = 22 } = {}) {
  const words = lines.flatMap((line, n) => {
    let x = -(line.reduce((sum, em) => sum + em, 0) + 0.34 * (line.length - 1)) * size / 2;
    return line.map((em) => {
      const word = { ...wordAt(x + em * size / 2, em * size, size), y: (n - (lines.length - 1) / 2) * size * 1.24 };
      x += (em + 0.34) * size;
      return word;
    });
  });
  return { words, rows: L.splitRows(words, seed, 100, room, own, force) };
}
const FRASE = [[2.2, 1.1], [1.4, 3.1], [2.9, 1.2], [3.6]];
test('cada linha: as palavras se separam nas linhas em que a frase quebrou', () => {
  const { words, rows } = phraseOf(FRASE);
  assert.deepEqual(words.map((word) => word.row.i), [0, 0, 1, 1, 2, 2, 3]);
  assert.ok(rows.every((row) => row.count === 4 && Math.abs(row.x) < 1e-9));
});
test('cada linha: vizinhas viram para lados opostos e nenhuma repete a outra', () => {
  for (const count of [2, 3, 4, 5, 6]) {
    const rows = Array.from({ length: count }, (_, i) => ({ i, count, seed: 3 }));
    const seen = Array.from({ length: 1200 }, (_, n) => rows.map((row) => L.rowTurn(row, n / 10, 22, 0).yaw));
    for (let i = 0; i + 1 < count; i += 2) assert.ok(seen.every((yaw) => Math.abs(yaw[i] + yaw[i + 1]) < 1e-9), 'cada par forma um x');
    for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
      assert.ok(seen.some((yaw) => Math.abs(yaw[a] - yaw[b]) > 15), `${count}: ${a} e ${b}`);
    }
    // Com o movimento próprio, linhas vizinhas nunca têm o mesmo jeito.
    const own = rows.map((row) => { const { pitch, roll, x, z } = L.rowTurn(row, 2, 22, 1); return [pitch, roll, x, z].map((v) => Number(v !== 0)).join(''); });
    own.forEach((way, i) => assert.ok(!i || way !== own[i - 1]));
  }
});
test('cada linha: o movimento é contínuo e devagar, e sem força não existe', () => {
  for (let seed = 0; seed < 4; seed++) {
    const row = { i: 0, count: 2, seed };
    let last = L.rowTurn(row, 0, 22, 1), speed = null;
    for (let t = 1 / 60; t < 120; t += 1 / 60) {
      const now = L.rowTurn(row, t, 22, 1);
      const next = Object.keys(now).map((key) => (now[key] - last[key]) * 60);
      assert.ok(Math.abs(next[Object.keys(now).indexOf('yaw')]) < 22, 'graus por segundo');
      if (speed) next.forEach((v, i) => assert.ok(Math.abs(v - speed[i]) < 0.4));
      [last, speed] = [now, next];
    }
    assert.ok(Object.values(L.rowTurn(row, 5, 0, 1)).every((v) => Math.abs(v) < 1e-12));
  }
});
test('cada linha: a linha vira como um bloco, em volta do próprio centro', () => {
  const words = [-150, 150].map((x) => ({ ...wordAt(x, 100, 100), timed: false, y: 60 }));
  L.splitRows(words, 0, 100, 800, 1);
  const straight = { yaw: 0, pitch: 0 }, pose = { up: 0, come: 1, deep: 0, line: 0, push: 0, dim: 0 };
  const turn = { x: 0, y: 0, z: 0, yaw: 20, pitch: 0, roll: 0 }, rad = 20 * Math.PI / 180;
  for (const word of words) {
    // Sem avanço, sobra só o giro: a ponta esquerda vem para perto e a direita afunda.
    const to = L.place(word, pose, 100, straight, turn);
    assert.ok(Math.abs(to.z + word.x * Math.sin(rad)) < 1e-9, `z ${to.z}`);
    assert.ok(Math.abs(word.x + to.x - word.x * Math.cos(rad)) < 1e-9, `x ${to.x}`);
    // Vir para a frente ao ser cantada não tira a palavra do lugar na tela.
    const seen = [0, 1].map((up) => {
      const at = L.place({ ...word, timed: true }, { ...pose, up }, 100, straight, turn);
      return L.project({ x: word.x + at.x, y: word.y + at.y, z: at.z }, straight, 830).x;
    });
    assert.ok(Math.abs(seen[0] - seen[1]) < 1e-9, `${seen}`);
  }
});
test('cada linha: a câmera balança menos para os lados e igual na vertical', () => {
  for (let t = 0; t < 60; t += 0.7) {
    const [whole, calm] = [L.camera(t), L.camera(t, 1)];
    assert.ok(Math.abs(calm.yaw - 0.35 * whole.yaw) < 1e-9);
    assert.equal(calm.pitch, whole.pitch);
  }
});
test('cada linha: a ponta de perto cabe na tela', () => {
  for (const own of [0, 1]) for (const room of [500, 640, 800]) for (const force of [22, 32, 45]) for (let seed = 0; seed < 4; seed++) {
    const { words } = phraseOf([[3, 1.5, 3], [2.4, 2], [1.2, 0.8]], { room, own, seed, force });
    for (let t = 0; t < 60; t += 0.3) for (const word of words) {
      const turn = L.rowTurn(word.row, t, Math.min(force, word.row.limit), own), lean = L.camera(t, 1);
      const to = L.place(word, still, 100, lean, turn);
      for (const side of [-0.5, 0.5]) {
        const edge = L.rotate({ x: side * word.width, y: 0 }, turn);
        const { x } = L.project({ x: word.x + to.x + edge.x, y: word.y + to.y + edge.y, z: to.z + edge.z }, lean, 830);
        assert.ok(Math.abs(x) < room, `${own} ${room} ${t} ${x}`);
      }
    }
  }
  assert.equal(phraseOf([[9, 9]], { room: 600 }).rows[0].limit, 0, 'maior que a tela, fica reta');
});
test('cada linha: uma linha não cobre a vizinha', () => {
  const cases = [[2, 1, 8.8], [3, 0.95, 9.2], [4, 0.8, 9.2], [4, 1, 7.2], [5, 0.72, 8.4], [6, 0.6, 8.6]];
  for (const [count, em, wide] of cases) for (const force of [22, 32, 45]) for (let seed = 0; seed < 4; seed++) {
    const size = em * 100;
    const { words, rows } = phraseOf(Array(count).fill(Array(9).fill((wide / em - 0.34 * 8) / 9)), { size, seed, force });
    for (let t = 0; t < 150; t += 0.7) {
      const lean = L.camera(t, 1);
      // Pontos no alto e no pé de cada palavra, contados em tamanhos da letra.
      const [tops, feet] = [-0.36, 0.36].map((tall) => rows.map((row) => words.filter((word) => word.row === row).map((word) => {
        const turn = L.rowTurn(row, t, Math.min(force, row.limit), 1);
        const to = L.place(word, still, 100, lean, turn), end = L.rotate({ x: 0, y: tall * size }, turn);
        return L.project({ x: word.x + to.x + end.x, y: word.y + to.y + end.y, z: to.z + end.z }, lean, 830);
      })));
      for (let i = 1; i < count; i++) for (const top of tops[i]) {
        const n = feet[i - 1].findIndex((foot, j, all) => all[j + 1] && foot.x <= top.x && all[j + 1].x >= top.x);
        if (n < 0) continue;
        const [a, b] = feet[i - 1].slice(n, n + 2);
        const foot = a.y + (b.y - a.y) * (top.x - a.x) / (b.x - a.x);
        assert.ok(top.y - foot > -0.09 * size, `${count} ${seed} ${t} ${i} ${(top.y - foot) / size}`);
      }
    }
  }
});
test('cada linha: as palavras não se encostam, nem chegando', () => {
  for (const force of [22, 32, 45]) for (let seed = 0; seed < 4; seed++) {
    const { words } = phraseOf(FRASE, { seed, force });
    for (let from = 0; from < 16; from += 1.9) for (let age = 0; age <= 2400; age += 1000 / 30) {
      const t = from + age / 1000, lean = L.camera(t, 1);
      const ends = words.map((word, i) => {
        const turn = L.rowTurn(word.row, t, Math.min(force, word.row.limit), 1);
        const to = L.place(word, { ...still, up: i % 2, ...L.entering(age, 1100 * i / words.length, 1100) }, 100, lean, turn);
        return [-0.5, 0.5].map((side) => {
          const edge = L.rotate({ x: side * word.width, y: 0 }, turn);
          return L.project({ x: word.x + to.x + edge.x, y: word.y + to.y + edge.y, z: to.z + edge.z }, lean, 830).x;
        });
      });
      for (let i = 1; i < words.length; i++) if (words[i - 1].row === words[i].row) assert.ok(ends[i][0] > ends[i - 1][1], `${seed} ${from} ${age} ${i} ${ends[i][0] - ends[i - 1][1]}`);
    }
  }
});
/* ── cada palavra do seu jeito ── */
// As pontas de cada palavra na tela, com a voz numa delas.
function edgesAt(words, t, { force = 22, tall = 0, sung = -1 } = {}) {
  const lean = L.camera(t, 1);
  return words.map((word, i) => {
    const row = L.rowTurn(word.row, t, Math.min(force, word.row.limit), 0.6);
    const own = L.wordTurn(word, row, t, force, Number(i === sung));
    const to = L.place(word, { ...still, up: Number(i <= sung) }, 100, lean, row);
    return [-0.5, 0.5].map((side) => {
      const edge = L.rotate({ x: side * word.width, y: tall * word.size }, own);
      return L.project({ x: word.x + to.x + edge.x, y: word.y + to.y + own.bob + edge.y, z: to.z + edge.z }, lean, 830);
    });
  });
}
test('cada palavra: vizinhas não se encostam, em nenhum tamanho', () => {
  const phrases = [FRASE, [[0.5, 0.6, 4, 0.5], [6, 2.4]], [[3, 3, 3], [0.6, 0.6, 0.6, 0.6]]];
  for (const lines of phrases) for (const size of [60, 100]) for (const force of [22, 32, 45]) for (let seed = 0; seed < 4; seed++) {
    const { words } = phraseOf(lines, { size, seed, own: 0.6, force });
    for (let t = 0; t < 120; t += 0.7) {
      const ends = edgesAt(words, t, { force, sung: Math.floor(t) % words.length });
      for (let i = 1; i < words.length; i++) if (words[i - 1].row === words[i].row) {
        const gap = (ends[i][0].x - ends[i - 1][1].x) / size;
        assert.ok(gap > 0.03, `${size} ${seed} ${t} ${i} ${gap}`);
      }
    }
  }
});
test('cada palavra: uma linha não cobre a vizinha', () => {
  for (const [count, em, wide] of [[2, 1, 8.8], [4, 0.8, 9.2], [6, 0.6, 8.6]]) for (const force of [22, 32, 45]) for (let seed = 0; seed < 4; seed++) {
    const size = em * 100;
    const { words } = phraseOf(Array(count).fill(Array(5).fill((wide / em - 0.34 * 4) / 5)), { size, seed, own: 0.6, force });
    for (let t = 0; t < 120; t += 0.7) {
      const sung = Math.floor(t) % words.length;
      const [tops, feet] = [-0.36, 0.36].map((tall) => edgesAt(words, t, { force, tall, sung }));
      words.forEach((above, a) => words.forEach((below, b) => {
        if (below.row.i !== above.row.i + 1) return;
        const [fl, fr] = feet[a], [tl, tr] = tops[b];
        for (const x of [Math.max(fl.x, tl.x), Math.min(fr.x, tr.x)]) {
          if (x < Math.max(fl.x, tl.x) || x > Math.min(fr.x, tr.x)) continue;
          const at = (l, r) => l.y + (r.y - l.y) * (x - l.x) / (r.x - l.x);
          assert.ok(at(tl, tr) - at(fl, fr) > -0.09 * size, `${count} ${seed} ${t} ${(at(tl, tr) - at(fl, fr)) / size}`);
        }
      }));
    }
  }
});
test('cada palavra: cada uma tem o próprio tempo, devagar, e a cantada se mexe mais', () => {
  const { words } = phraseOf(FRASE, { own: 0.6 });
  const flat = { yaw: 0, pitch: 0, roll: 0 };
  const most = (word, loud) => { let top = 0; for (let t = 0; t < 60; t += 0.1) top = Math.max(top, Math.abs(L.wordTurn(word, flat, t, 22, loud).yaw)); return top; };
  for (const word of words) {
    assert.ok(most(word, 1) > 2 * most(word, 0) && most(word, 0) > 0);
    assert.ok(most(word) > most(word, 0) && most(word) < most(word, 1), 'sem tempo, fica no meio');
    let last = L.wordTurn(word, flat, 0, 22, 1);
    for (let t = 1 / 60; t < 60; t += 1 / 60) {
      const now = L.wordTurn(word, flat, t, 22, 1);
      for (const key of ['yaw', 'pitch', 'roll']) assert.ok(Math.abs(now[key] - last[key]) * 60 < 8, 'graus por segundo');
      last = now;
    }
    assert.deepEqual(Object.values(L.wordTurn(word, { yaw: 9, pitch: 1, roll: 2 }, 5, 0, 1)).map(Math.abs), [9, 1, 2, 0], 'sem força, só a linha');
  }
  for (let i = 1; i < words.length; i++) {
    let apart = 0;
    for (let t = 0; t < 60; t += 0.5) apart = Math.max(apart, Math.abs(L.wordTurn(words[i], flat, t, 22, 1).pitch - L.wordTurn(words[i - 1], flat, t, 22, 1).pitch));
    assert.ok(apart > 4, `${i} e a anterior juntas`);
  }
});
test('cada palavra: a atenção chega com a voz e vai embora aos poucos', () => {
  const word = { t: 10, end: 10.2 };
  assert.equal(L.voicing(word, 9), 0);
  assert.equal(L.voicing(word, 13), 0);
  assert.ok(L.voicing(word, 10.25) > 0.9);
  assert.ok(L.voicing({ t: 10, end: 16 }, 15) === 1, 'na palavra prolongada, fica até o fim');
  for (let t = 9; t < 13; t += 1 / 60) assert.ok(Math.abs(L.voicing(word, t + 1 / 60) - L.voicing(word, t)) < 0.05);
});
test('profundidade: a conta do vídeo é a mesma do CSS', () => {
  const view = 900, rad = Math.PI / 180;
  const times = (a, b) => a.map((row) => b[0].map((_, j) => row.reduce((sum, v, n) => sum + v * b[n][j], 0)));
  const flat = { yaw: 0, pitch: 0, roll: 0 };
  for (const [cam, turn] of [[{ yaw: 6, pitch: -2 }, flat], [{ yaw: -7, pitch: 1.5 }, flat], [{ yaw: 2, pitch: 1 }, { yaw: 26, pitch: -13, roll: 2.5 }]]) {
    const [cy, sy, cp, sp] = [Math.cos(cam.yaw * rad), Math.sin(cam.yaw * rad), Math.cos(cam.pitch * rad), Math.sin(cam.pitch * rad)];
    // As matrizes da especificação de transform: perspective(), rotateX() e rotateY().
    const matrix = [
      [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, -1 / view, 1]],
      [[1, 0, 0, 0], [0, cp, -sp, 0], [0, sp, cp, 0], [0, 0, 0, 1]],
      [[cy, 0, sy, 0], [0, 1, 0, 0], [-sy, 0, cy, 0], [0, 0, 0, 1]],
    ].reduce(times);
    // rotateX() rotateY() rotateZ() da palavra, em volta do centro dela.
    const [ty, uy, tp, up, tr, ur] = [turn.yaw, turn.pitch, turn.roll].flatMap((deg) => [Math.sin(deg * rad), Math.cos(deg * rad)]);
    const spin = [[[1, 0, 0], [0, up, -tp], [0, tp, up]], [[uy, 0, ty], [0, 1, 0], [-ty, 0, uy]], [[ur, -tr, 0], [tr, ur, 0], [0, 0, 1]]].reduce(times);
    const css = ({ x, y, z }, [dx, dy] = [0, 0]) => {
      const [ox, oy, oz] = times(spin, [[dx], [dy], [0]]).flat();
      const [px, py, , w] = times(matrix, [[x + ox], [y + oy], [z + oz], [1]]).flat();
      return [px / w, py / w];
    };
    for (const at of [{ x: 210, y: -40, z: 25 }, { x: -480, y: 160, z: -300 }]) {
      const p = L.project(at, cam, view, turn), h = 1e-4, [x, y] = css(at);
      const [ax, ay] = css(at, [h, 0]), [bx, by] = css(at, [0, h]);
      [[p.x, x], [p.y, y], [p.a, (ax - x) / h], [p.b, (ay - y) / h], [p.c, (bx - x) / h], [p.d, (by - y) / h]]
        .forEach(([a, b]) => assert.ok(Math.abs(a - b) < 1e-4, `${a} ${b}`));
    }
  }
});
test('profundidade: chegada e saída começam e terminam sem tranco', () => {
  assert.deepEqual([L.arrival(-1, 500), L.arrival(0, 500), L.arrival(500, 500), L.arrival(900, 0)], [0, 0, 1, 1]);
  assert.deepEqual([L.passing(-1, 500), L.passing(500, 500), L.passing(900, 500)], [0, 1, 1]);
  assert.ok(L.passing(8, 500) < 1e-4 && L.arrival(8, 500) < 0.01 && L.arrival(492, 500) > 0.999);
});
test('profundidade: a linha que sai acaba antes de a seguinte precisar sair', () => {
  const rows = L.rows(L.parse('[00:01.00]Um\n[00:01.40]Dois\n[00:02.60]<00:02.60>Tres <00:03.00>vozes<00:04.00>\n[00:30.00]Quatro').lines);
  assert.ok(rows.some((row) => row.gap) && rows.some((row) => row.words));
  assert.equal(L.lineTiming(rows, rows.length - 1, 1).exit, 0);
  for (const rate of [0.5, 1, 2]) rows.forEach((row, i) => {
    const { leave, exit, arrive } = L.lineTiming(rows, i, rate, true);
    assert.equal(L.lineTiming(rows, i, rate).exit, leave, 'plana, a linha some antes de a próxima entrar');
    const span = (n) => (rows[n + 1] ? (rows[n + 1].t - rows[n].t) / rate * 1000 : Infinity);
    assert.ok(exit >= leave && exit <= 560 && exit - leave <= span(i + 1) * 0.25 + 1e-6);
    assert.ok(arrive <= 1100 && arrive <= span(i) * 0.5);
  });
});
test('profundidade: o tempo de cada grupo vem das marcas dentro dele', () => {
  const { groups } = L.linePieces('Uma inventada, fim');
  const words = [{ from: 0, to: 3, t: 1, end: 2 }, { from: 4, to: 9, t: 2, end: 3 }, { from: 9, to: 14, t: 3, end: 5 }];
  assert.deepEqual(L.groupTimes(groups, words), [{ t: 1, end: 2 }, { t: 2, end: 5 }, null]);
});
