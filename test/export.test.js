import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { downloadFile, exportGuild } from '../src/export.js';
import { readJson, readJsonl } from '../src/store.js';
import { apiError, fakeRest, guildExport, ids, messages, OLD } from './fixtures.js';

const temp = mkdtempSync(join(tmpdir(), 'export-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const makeMessages = (count, start = 1000) =>
  Array.from({ length: count }, (_, i) => ({ ...messages.plain, id: String(100000000000000000n + BigInt(start + i)) }));

/** Servidor falso com a paginação da API: página do mais novo ao mais antigo. */
function setup({ history = {}, threads = [], archived = {}, channels = guildExport.channels, override = () => {}, ...options } = {}) {
  const { guild, roles, emojis, stickers } = guildExport;
  const lists = { '': guild, '/roles': roles, '/channels': channels, '/emojis': emojis, '/stickers': stickers, '/threads/active': { threads } };
  const rest = fakeRest((method, route, { query } = {}) => {
    assert.equal(method, 'GET');
    const custom = override(route, query);
    if (custom) return structuredClone(custom);
    const guildRoute = route.replace(`/guilds/${OLD}`, '');
    if (guildRoute in lists) return structuredClone(lists[guildRoute]);
    if (route.startsWith('/guilds/')) throw apiError(404);
    const [, id, kind] = route.match(/^\/channels\/(\d+)\/(messages|threads\/archived\/\w+)$/) ?? assert.fail(route);
    if (kind !== 'messages') return { threads: structuredClone(archived[`${id}/${kind.split('/')[2]}`] ?? []), has_more: false };
    const newer = (history[id] ?? []).filter((message) => BigInt(message.id) > BigInt(query.get('after')));
    return structuredClone(newer.slice(0, Number(query.get('limit'))).reverse());
  });
  const downloads = [];
  const download = async (url, path) => {
    downloads.push(url);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '1234');
  };
  const dataDir = mkdtempSync(join(temp, 'd-'));
  return { rest: { get: rest.get }, calls: rest.calls, downloads, download, dataDir, oldGuildId: OLD, log() {}, ...options };
}
const savedIds = async ({ dataDir }, id) =>
  (await Array.fromAsync(readJsonl(join(dataDir, 'export', 'messages', `${id}.jsonl`)))).map((message) => message.id);
const file = ({ dataDir }, ...path) => join(dataDir, 'export', ...path);

test('pagina em ordem, retoma linha truncada sem duplicar e inclui as novas', async () => {
  const history = { [ids.general]: makeMessages(250) };
  const options = setup({ history });
  assert.equal((await exportGuild(options)).complete, true);
  const expected = history[ids.general].map(({ id }) => id);
  assert.deepEqual(await savedIds(options, ids.general), expected);

  appendFileSync(file(options, 'messages', `${ids.general}.jsonl`), '{"id":"trunc');
  const added = makeMessages(3, 2000);
  history[ids.general].push(...added);
  await exportGuild(options);
  assert.deepEqual(await savedIds(options, ids.general), [...expected, ...added.map(({ id }) => id)]);
});

test('grava estrutura, assets e MD com link para o anexo', async () => {
  const options = setup({ history: { [ids.general]: [messages.attachment] }, threads: guildExport.threads });
  const report = await exportGuild(options);
  assert.equal(report.complete, true);
  assert.deepEqual(readJson(file(options, 'report.json')), report);
  const saved = readJson(file(options, 'guild.json'));
  assert.equal(saved.threads.length, 3);
  assert.equal(saved.extras.onboarding, null);
  assert.ok(existsSync(file(options, 'assets', 'icon.png')));
  assert.ok(existsSync(file(options, 'assets', 'emojis', `${ids.emoji}.png`)));
  const md = readFileSync(file(options, 'channels', 'Comunidade', `geral--${ids.general}.md`), 'utf8');
  assert.match(md, new RegExp(`\\]\\(\\.\\./\\.\\./attachments/${ids.general}/`));
  assert.ok(existsSync(file(options, 'channels', '_sem-categoria', `geral--${ids.generalTwin}.md`)));
  assert.ok(readdirSync(file(options, 'channels', 'Comunidade', `dúvidas--${ids.forum}`)).length);
  assert.ok(report.warnings.some((text) => /novidades.*0 mensagens/.test(text)));
});

test('threads arquivadas: segue has_more, não perde empate e inclui privadas', async () => {
  const stamp = '2024-04-01T12:00:00.123456+00:00';
  const make = (id) => ({ ...guildExport.threads[1], id, thread_metadata: { archive_timestamp: stamp } });
  const befores = [];
  const options = setup({
    archived: { [`${ids.general}/private`]: [guildExport.threads[0]] },
    override(route, query) {
      if (route !== `/channels/${ids.general}/threads/archived/public`) return;
      const before = query.get('before');
      befores.push(before);
      return before ? { threads: [make('1'), make('2')], has_more: false } : { threads: [make('1')], has_more: true };
    },
  });
  await exportGuild(options);
  assert.deepEqual(befores, [null, '2024-04-01T12:00:00.124Z']);
  assert.deepEqual(readJson(file(options, 'guild.json')).threads.map(({ id }) => id).sort(), ['1', ids.privateThread, '2'].sort());
});

test('anexo expirado renova o link; falha não aborta e é tentada de novo na próxima execução', async () => {
  const [attachment] = messages.attachment.attachments;
  const forwarded = { ...messages.forwarded, message_snapshots: [{ message: { attachments: [{ ...attachment, id: '701', url: 'quebrado' }] } }] };
  const fresh = { ...messages.attachment, attachments: [{ ...attachment, url: 'novo' }] };
  const options = setup({
    history: { [ids.general]: [forwarded, messages.attachment] },
    override: (route) => route.endsWith(`/messages/${fresh.id}`) && fresh,
  });
  const { download } = options;
  const failing = async (url, path) => {
    if (url === attachment.url) throw apiError(403);
    if (url === 'quebrado') throw new Error('rede');
    return download(url, path);
  };
  const report = await exportGuild({ ...options, download: failing });
  assert.equal(report.complete, false);
  assert.equal(report.warnings.filter((text) => text.startsWith('Anexo')).length, 1);
  assert.ok(options.downloads.includes('novo'));
  assert.equal((await savedIds(options, ids.general)).length, 2);

  options.downloads.length = 0;
  assert.equal((await exportGuild(options)).complete, true);
  assert.ok(options.downloads.includes('quebrado'));
  assert.ok(!options.downloads.includes('novo'));
});

test('erro em um canal vai para o relatório e os demais continuam', async () => {
  const options = setup({
    history: { [ids.news]: [messages.plain] },
    override(route) { if (route === `/channels/${ids.general}/messages`) throw apiError(403); },
  });
  const report = await exportGuild(options);
  assert.equal(report.complete, false);
  assert.ok(report.warnings.some((text) => text.includes(ids.general) && text.includes('403')));
  assert.equal((await savedIds(options, ids.news)).length, 1);
});

test('canal que sumiu continua em guild.json, nas mensagens e no MD', async () => {
  const history = { [ids.news]: [messages.plain] };
  const options = setup({ history });
  await exportGuild(options);
  const later = setup({ history, channels: guildExport.channels.filter(({ id }) => id !== ids.news), dataDir: options.dataDir });
  const { warnings } = await exportGuild(later);
  assert.ok(readJson(file(options, 'guild.json')).channels.some(({ id }) => id === ids.news));
  assert.equal((await savedIds(options, ids.news)).length, 1);
  assert.match(readFileSync(file(options, 'channels', 'Comunidade', `novidades--${ids.news}.md`), 'utf8'), /vamos marcar/);
  assert.ok(warnings.some((text) => text.includes(ids.news)));
});

test('--exclude pula canal, suas threads e os canais da categoria; ID errado é recusado', async () => {
  const options = setup({ threads: guildExport.threads, exclude: [ids.category] });
  await exportGuild(options);
  const read = options.calls.filter(({ route }) => /^\/channels\//.test(route)).map(({ route }) => route.split('/')[2]);
  assert.deepEqual([...new Set(read)], [ids.generalTwin]);
  await assert.rejects(exportGuild({ ...options, exclude: ['123'] }), /123/);
});

test('membros são paginados e o arquivo guarda só id, nome e cargos', async () => {
  const pages = { 0: [{ user: { id: '5', username: 'ana' }, roles: ['1'], nick: null }], 5: [{ user: { id: '7', username: 'b' }, roles: [], nick: 'Bia' }] };
  const options = setup({ members: true, override: (route, query) => route.endsWith('/members') && (pages[query.get('after')] ?? []) });
  await exportGuild(options);
  assert.deepEqual(readJson(file(options, 'members.json')), [{ id: '5', name: 'ana', roleIds: ['1'] }, { id: '7', name: 'Bia', roleIds: [] }]);
});

test('canal oculto deixa o relatório incompleto e mensagens vazias geram aviso', async () => {
  const empty = makeMessages(3).map((message) => ({ ...message, content: '' }));
  const report = await exportGuild(setup({ history: { [ids.general]: empty }, hiddenChannels: [{ id: '9', name: 'secreto' }] }));
  assert.equal(report.complete, false);
  assert.ok(report.warnings.some((text) => text.includes('Message Content')));
});

test('recusa misturar a exportação de outro servidor', async () => {
  const options = setup();
  await exportGuild(options);
  await assert.rejects(exportGuild({ ...options, oldGuildId: '999' }), /outro servidor/);
});

test('downloadFile grava o arquivo inteiro sem deixar temporário', async () => {
  const path = join(temp, 'x', 'a.txt');
  await downloadFile('data:text/plain,1234', path);
  assert.equal(readFileSync(path, 'utf8'), '1234');
  assert.ok(!existsSync(`${path}.tmp`));
});
