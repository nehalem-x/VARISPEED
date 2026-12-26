'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const { join } = require('node:path');

test('Acha o link no meio de um texto compartilhado', () => {
  const context = { window: {}, URL, DOMException, setTimeout, clearTimeout };
  vm.runInNewContext(readFileSync(join(__dirname, '../remote-import.js'), 'utf8'), context);
  const { parse, find } = context.window.RemoteImport;
  assert.equal(parse('Escuta isso: https://youtu.be/abc?t=3.').url, 'https://youtu.be/abc?t=3');
  assert.equal(parse('youtu.be/abc').url, 'https://youtu.be/abc');
  assert.equal(find('sem link nenhum'), '');
});

test('Cancelar o login enquanto a janela ainda abre fecha a janela', async () => {
  const calls = [];
  const ctrl = new AbortController();
  const context = {
    window: {}, DOMException, setTimeout, clearTimeout,
    fetch: async (url) => {
      calls.push(url);
      if (url.endsWith('/start')) ctrl.abort(); // cancelado antes de a janela responder
      return { ok: true, json: async () => ({ dedicated: { login_open: true } }) };
    },
  };
  vm.runInNewContext(readFileSync(join(__dirname, '../remote-import.js'), 'utf8'), context);
  await assert.rejects(context.window.RemoteImport.youtubeLogin({ signal: ctrl.signal }), { name: 'AbortError' });
  assert.deepEqual(calls, ['/api/auth/dedicated/start', '/api/auth/dedicated/cancel']);
});
