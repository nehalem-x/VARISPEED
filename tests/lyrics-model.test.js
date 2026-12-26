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
    { t: 10.5, text: 'Primeira linha' }, { t: 20.5, text: 'Refrão de mentira' },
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
  assert.deepEqual(L.lineTiming(rows, 2, 1), { enter: 1800, stretch: 2, leave: 0 });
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
