'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const Core = require('../core.js');

const read = (name) => readFileSync(join(__dirname, '..', name), 'utf8');
const slice = (text, from, to) => {
  const a = text.indexOf(from), b = text.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `Trecho ausente: ${from}`);
  return text.slice(a, b);
};

// Executa o record() real com um banco de mentira que devolve cópias, como o IndexedDB.
function library() {
  const disk = new Map();
  const context = {
    Blob, File, Map, Set, console, CustomEvent: class { constructor(type, init) { this.detail = init.detail; } },
    readyPromise: Promise.resolve(), items: [], LIMIT: 200, removedIds: new Set(), activeId: '', mounted: false,
    cache: new Map(), durable: new Set(), writes: 0, said: [],
    sameMedia: (a, b) => a.fileName === b.fileName && a.size === b.size && a.lastModified === b.lastModified,
    finite: (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d),
    normalize: (data) => ({ ...data }), uid: () => 'id-1', now: () => 1,
    write() {}, refresh() {}, notifyChange() {}, refreshDetails() {},
    async storeMedia(item, blob) {
      context.writes += 1;
      if (context.full) throw new Error('cota');
      disk.set(item.id, new File([await blob.arrayBuffer()], blob.name, { type: blob.type, lastModified: blob.lastModified }));
    },
    async loadMedia(id) {
      const blob = disk.get(id);
      if (!blob) return null;
      context.cache.set(id, blob);
      context.durable.add(id);
      return blob;
    },
  };
  context.document = { dispatchEvent: (event) => context.said.push(event.detail.text) };
  vm.runInNewContext(`${slice(read('library.js'), '  const sameBlob =', '  async function hydrate(')}\nthis.record = record;`, context);
  return context;
}
const song = () => new File(['som'], 'a.mp3', { lastModified: 5 });
const data = { title: 'a', fileName: 'a.mp3', size: 3, lastModified: 5, sourceType: 'local' };

test('música salva passa a ser lida da cópia guardada, e não do arquivo original', async () => {
  const lib = library();
  const original = song();
  await lib.record(data, original);
  assert.notEqual(lib.cache.get('id-1'), original);
  assert.equal(await lib.cache.get('id-1').text(), 'som');
});

test('escolher de novo o mesmo arquivo não grava outra cópia nem volta a depender do original', async () => {
  const lib = library();
  await lib.record(data, song());
  const again = song();
  await lib.record(data, again);
  assert.equal(lib.writes, 1);
  assert.notEqual(lib.cache.get('id-1'), again);
});

test('sem espaço para guardar, a música continua tocável nesta sessão e o aviso aparece', async () => {
  const lib = library();
  lib.full = true;
  const original = song();
  await lib.record(data, original);
  assert.equal(lib.cache.get('id-1'), original);
  assert.match(lib.said.join(), /só até fechar/);
});

test('o relógio vira o minuto em vez de mostrar 60 segundos', () => {
  assert.equal(Core.fmtTime(59.996), '1:00.00');
  assert.equal(Core.fmtTime(239.997), '4:00.00');
  assert.equal(Core.fmtTime(59.99), '0:59.99');
});

test('a memória de um áudio longo é estimada antes de abrir', () => {
  assert.equal(Core.pcmBytes(3600, 48000, 2), 3600 * 48000 * 2 * 4);
  assert.ok(Core.pcmBytes(4 * 60) < Core.LONG_AUDIO_BYTES, 'música comum');
  assert.ok(Core.pcmBytes(90 * 60) < Core.LONG_AUDIO_BYTES, 'uma hora e meia');
  assert.ok(Core.pcmBytes(5 * 3600) > Core.LONG_AUDIO_BYTES, 'cinco horas');
});

const app = read('app.js');
test('nenhum áudio longo demais escapa da conferência pelo tamanho do arquivo', () => {
  const probe = Number(/const PROBE_BYTES = (\d+) \* 1024 \* 1024/.exec(app)[1]) * 1024 * 1024;
  const seconds = Core.LONG_AUDIO_BYTES / Core.pcmBytes(1);
  assert.ok(probe <= seconds * 24000 / 8, 'voz a 24 kbps');
});

test('nenhum caminho troca a música enquanto o vídeo da letra é gerado', () => {
  for (const [from, to] of [
    ['  async function load(file', '  async function ingest('],
    ['  async function openLibraryMedia(', '  const linkAbort ='],
    ['  async function importRemoteAudio(', '  /* Reabertura a partir da biblioteca.'],
  ]) assert.match(slice(app, from, to), /videoHolds\(|videoDone\(/, from.trim());
  // O vídeo também pode começar durante o download ou a decodificação.
  assert.match(slice(app, '  async function ingest(', '      const nextUrl ='), /await videoDone\(\);\s*if \(intent !== mediaIntent\) return null;/);
});

test('sair no meio de uma gravação ou de um vídeo pede confirmação', () => {
  const leave = slice(app, "  window.addEventListener('beforeunload', (e) => {", '  // Formato do arquivo');
  for (const name of ['state.exporting', 'lyrics.busy', 'libraryAddBusy']) assert.ok(leave.includes(name), name);
});

test('a posição da música também é guardada quando a página vai para o fundo', () => {
  assert.match(app, /addEventListener\('pagehide', saveActiveState\)/);
});

test('o player trata o erro do elemento de áudio', () => {
  assert.match(app, /state\.audio\.addEventListener\('error'/);
});
