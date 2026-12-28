import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig, readOnly } from '../src/config.js';
import { appendJsonl, readJson, readJsonl, repairJsonl, safeName, writeJson } from '../src/store.js';
import { fakeRest, NEW, OLD } from './fixtures.js';

const temp = () => mkdtempSync(join(tmpdir(), 'migracao-'));

test('safeName gera nomes válidos no Windows', () => {
  assert.equal(safeName('dúvidas 🎉'), 'dúvidas 🎉');
  assert.equal(safeName('a/b:c?'), 'a-b-c-');
  assert.equal(safeName('fim. .'), 'fim');
  assert.equal(safeName('CON'), '_CON');
  assert.equal(safeName(''), 'sem-nome');
  assert.equal([...safeName('🎉'.repeat(80))].length, 60);
});

test('JSONL ignora e repara a última linha truncada', async () => {
  const path = join(temp(), 'sub', 'a.jsonl');
  await appendJsonl(path, { id: 'á1' });
  appendFileSync(path, '{"id":"2');
  assert.deepEqual(await Array.fromAsync(readJsonl(path)), [{ id: 'á1' }]);
  repairJsonl(path);
  await appendJsonl(path, { id: '2' });
  assert.deepEqual(await Array.fromAsync(readJsonl(path)), [{ id: 'á1' }, { id: '2' }]);
  writeFileSync(path, 'x'.repeat(100_000));
  repairJsonl(path);
  assert.equal(readFileSync(path, 'utf8'), '');
  writeFileSync(path, 'ruim\n{}\n');
  await assert.rejects(Array.fromAsync(readJsonl(path)), /linha 1/);
});

test('JSON corrompido lança erro em vez de usar o fallback', () => {
  const path = join(temp(), 'a.json');
  assert.deepEqual(readJson(path, { vazio: true }), { vazio: true });
  writeJson(path, { a: 1 });
  assert.deepEqual(readJson(path), { a: 1 });
  writeFileSync(path, '{');
  assert.throws(() => readJson(path, {}), /Não foi possível ler/);
});

test('config valida IDs e recusa servidores iguais', () => {
  const dir = temp();
  assert.throws(() => loadConfig(dir), /INSTALACAO/);
  const env = (old, fresh) => writeFileSync(join(dir, '.env'), `\uFEFFDISCORD_TOKEN=abc\nOLD_GUILD_ID=${old}\nNEW_GUILD_ID=${fresh}\n`);
  env(OLD, NEW);
  assert.deepEqual(loadConfig(dir), { token: 'abc', oldGuildId: OLD, newGuildId: NEW, dataDir: dir });
  env(OLD, OLD);
  assert.throws(() => loadConfig(dir), /iguais/);
  env('12', NEW);
  assert.throws(() => loadConfig(dir), /OLD_GUILD_ID/);
});

test('readOnly expõe somente leitura', async () => {
  const safe = readOnly(fakeRest({ 'GET /x': [1] }));
  assert.deepEqual(Object.keys(safe), ['get']);
  assert.deepEqual(await safe.get('/x'), [1]);
});
