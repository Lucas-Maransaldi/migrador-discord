import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { restore } from '../src/restore.js';
import { readJson, writeJson } from '../src/store.js';
import { apiError, fakeRest, guildExport, ids, NEW, OLD } from './fixtures.js';

const BOT_ROLE = '200000000000000001';

function setup(t, { change, report = { complete: true }, fail = () => {} } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'restore-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const dump = structuredClone(guildExport);
  change?.(dump);
  writeJson(join(dataDir, 'export', 'guild.json'), dump);
  writeJson(join(dataDir, 'export', 'report.json'), report);
  for (const [folder, name] of [['emojis', `${ids.emoji}.png`], ['stickers', `${ids.sticker}.png`], ['', 'icon.png']]) {
    mkdirSync(join(dataDir, 'export', 'assets', folder), { recursive: true });
    writeFileSync(join(dataDir, 'export', 'assets', folder, name), 'img');
  }

  // Servidor novo com memória, para testar a retomada.
  const server = {
    guild: { id: NEW, features: [], premium_tier: 0, verification_level: 0 },
    roles: [{ id: NEW, name: '@everyone', position: 0, permissions: '0' }, { id: BOT_ROLE, name: 'Migração', position: 1, permissions: '8', managed: true }],
    channels: [{ id: '200000000000000002', type: 0, name: 'padrão', position: 0, parent_id: null, permission_overwrites: [] }],
    emojis: [], stickers: [],
  };
  let next = 300000000000000000n;
  const rest = fakeRest((method, route, { body }) => {
    fail(method, route, body);
    if (route === '/users/@me') return { id: ids.bot };
    if (route === `/guilds/${NEW}/members/${ids.bot}`) return { roles: [BOT_ROLE] };
    const [, , , kind] = route.split('/');
    if (method === 'GET') return structuredClone(kind ? server[kind] : server.guild);
    if (method === 'POST') {
      const item = { position: 1, ...structuredClone(body), id: String(++next) };
      item.available_tags = body.available_tags?.map((tag) => ({ ...tag, id: String(++next) }));
      server[kind].push(item);
      return structuredClone(item);
    }
    if (route === `/guilds/${NEW}`) return structuredClone(Object.assign(server.guild, body));
    return {};
  });
  const run = (options) => restore({ rest, oldGuildId: OLD, newGuildId: NEW, dataDir, apply: true, log: () => {}, ...options });
  const writes = () => rest.calls.filter(({ method }) => method !== 'GET');
  const posts = (kind) => rest.calls.filter(({ method, route }) => method === 'POST' && route.endsWith(`/${kind}`));
  const state = () => readJson(join(dataDir, 'state.json'));
  return { dataDir, server, rest, run, writes, posts, state };
}

test('simulação não escreve na API nem no disco', async (t) => {
  const { dataDir, run, writes } = setup(t);
  const { created, warnings } = await run({ apply: false });
  assert.deepEqual(writes(), []);
  assert.equal(existsSync(join(dataDir, 'state.json')), false);
  assert.deepEqual(created, { roles: 2, channels: 7, emojis: 1, stickers: 1 });
  assert.ok(warnings.some((text) => text.includes('Outro Bot')));
});

test('cria na ordem certa, só no servidor novo, e grava o mapa', async (t) => {
  const { run, writes, posts, state, server } = setup(t);
  await run();
  const map = state();

  assert.deepEqual(posts('roles').map(({ options }) => options.body.name), ['Admin', 'Membro']);
  assert.deepEqual(posts('roles')[1].options.body.colors, { primary_color: 3447003 });
  assert.equal(map.roles[ids.botRole], undefined);
  assert.equal(map.roles[OLD], NEW);

  const channels = posts('channels').map(({ options }) => options.body);
  assert.equal(channels[0].type, 4);
  assert.deepEqual(channels.map(({ type }) => type), [4, 0, 0, 2, 0, 5, 15]);
  assert.equal(channels.find(({ name }) => name === 'Voz').bitrate, 96000);
  assert.equal(channels.find(({ name }) => name === 'novidades').parent_id, map.channels[ids.category]);
  assert.notEqual(map.channels[ids.general], map.channels[ids.generalTwin]);
  assert.equal(map.tags[ids.tag], server.channels.find(({ type }) => type === 15).available_tags[0].id);

  const community = writes().findIndex(({ options }) => options.body.features);
  assert.ok(community < writes().findIndex(({ options }) => options.body.type === 5));
  assert.deepEqual(writes()[community].options.body, {
    features: ['COMMUNITY'], rules_channel_id: map.channels[ids.rules], public_updates_channel_id: map.channels[ids.general],
    verification_level: 1, explicit_content_filter: 2,
  });

  const [sticker] = posts('stickers');
  assert.equal(sticker.options.files[0].key, 'file');
  assert.equal(sticker.options.appendToFormData, true);
  assert.match(posts('emojis')[0].options.body.image, /^data:image\/png;base64,/);

  const newIds = [...Object.values(map.channels), ...Object.values(map.roles)];
  for (const { route } of writes()) {
    const [, root, id] = route.split('/');
    assert.ok(root === 'guilds' ? id === NEW : newIds.includes(id), route);
  }
  const positions = writes().find(({ method, route }) => method === 'PATCH' && route === `/guilds/${NEW}/channels`).options.body;
  assert.ok(positions.every((item) => !('parent_id' in item)));
});

test('ordem dos cargos mantém o do bot acima', async (t) => {
  const { run, writes, state } = setup(t);
  await run();
  const { body } = writes().find(({ method, route }) => method === 'PATCH' && route === `/guilds/${NEW}/roles`).options;
  const { roles } = state();
  assert.deepEqual(body, [{ id: roles[ids.member], position: 1 }, { id: roles[ids.admin], position: 2 }, { id: BOT_ROLE, position: 3 }]);
});

test('remapeia permissões de cargos e relata as descartadas', async (t) => {
  const { run, posts, state } = setup(t);
  const { warnings } = await run();
  const general = posts('channels').find(({ options }) => options.body.topic === 'Conversa livre').options.body;
  assert.deepEqual(general.permission_overwrites, [
    { id: NEW, type: 0, allow: '0', deny: '2048' },
    { id: state().roles[ids.member], type: 0, allow: '2048', deny: '0' },
  ]);
  assert.ok(warnings.some((text) => text.includes('cargo Outro Bot') && text.includes(`membro ${ids.ana}`)));
});

test('retomada após queda não duplica e preserva chaves de outros módulos', async (t) => {
  let down = true;
  const context = setup(t, { fail: (method, _route, body) => {
    if (down && method === 'POST' && body.name === 'Voz') throw new Error('rede caiu');
  } });
  await assert.rejects(context.run(), /rede caiu/);
  const partial = context.state();
  assert.ok(partial.channels[ids.general]);
  writeJson(join(context.dataDir, 'state.json'), { ...partial, threads: { a: 'b' }, webhooks: { c: { id: '1', token: 'x' } } });

  down = false;
  await context.run();
  const { created } = await context.run();
  assert.deepEqual(created, { roles: 0, channels: 0, emojis: 0, stickers: 0 });
  assert.equal(context.server.roles.length, 4);
  assert.equal(context.server.channels.length, 8);
  assert.deepEqual(context.state().threads, { a: 'b' });
  assert.deepEqual(context.state().webhooks, { c: { id: '1', token: 'x' } });
});

test('recria e relata item apagado à mão', async (t) => {
  const { run, server, state } = setup(t);
  await run();
  const oldId = state().channels[ids.voice];
  server.channels = server.channels.filter(({ id }) => id !== oldId);
  const { created, warnings } = await run();
  assert.equal(created.channels, 1);
  assert.notEqual(state().channels[ids.voice], oldId);
  assert.ok(warnings.some((text) => text.includes('foi apagado')));
});

test('erro em um item não derruba os demais; 401 e 403 repetidos abortam', async (t) => {
  const failing = (status, matches) => (method, _route, body) => {
    if (method === 'POST' && matches(body)) throw apiError(status);
  };
  const one = setup(t, { fail: failing(400, ({ name }) => name === 'Voz') });
  const { created, warnings } = await one.run();
  assert.equal(created.channels, 6);
  assert.ok(warnings.some((text) => text.includes('Falha em canal "Voz"')));

  const unauthorized = setup(t, { fail: failing(401, () => true) });
  await assert.rejects(unauthorized.run(), { status: 401 });
  assert.equal(unauthorized.posts('roles').length, 1);

  const forbidden = setup(t, { fail: failing(403, ({ type }) => type !== undefined) });
  await assert.rejects(forbidden.run(), { status: 403 });
  assert.equal(forbidden.posts('channels').length, 3);
});

test('cria canais exigidos pela Comunidade e não cria fóruns se a ativação falhar', async (t) => {
  let refuse = true;
  const context = setup(t, {
    change: ({ guild }) => Object.assign(guild, { rules_channel_id: ids.news, public_updates_channel_id: null }),
    fail: (_method, _route, body) => {
      if (refuse && body?.features) throw apiError(400);
    },
  });
  context.server.channels = [];
  const { warnings } = await context.run();
  assert.ok(warnings.some((text) => text.startsWith('Sem Comunidade') && text.includes('dúvidas')));
  refuse = false;
  await context.run();
  assert.equal(context.server.channels.filter(({ name }) => name === 'atualizações').length, 1);
  assert.ok(context.server.channels.some(({ type }) => type === 15));
});

test('fórum: emoji das tags remapeado e tópico longo completado por edição', async (t) => {
  const topic = 'x'.repeat(2000);
  const { run, posts, state, writes } = setup(t, { change: ({ channels }) => {
    const forum = channels.find(({ type }) => type === 15);
    forum.topic = topic;
    Object.assign(forum.available_tags[0], { emoji_id: ids.emoji, emoji_name: null });
  } });
  await run();
  const forum = posts('channels').find(({ options }) => options.body.type === 15).options.body;
  assert.equal(forum.topic.length, 1024);
  assert.equal(forum.available_tags[0].emoji_id, state().emojis[ids.emoji]);
  assert.equal(writes().find(({ route }) => route === `/channels/${state().channels[ids.forum]}`).options.body.topic, topic);
});

test('respeita limites e pula Lottie', async (t) => {
  const { run, server, posts } = setup(t, { change: ({ stickers }) => { stickers[0].format_type = 3; } });
  server.emojis = Array.from({ length: 50 }, (_, i) => ({ id: String(i), animated: false }));
  server.channels = Array.from({ length: 499 }, (_, i) => ({ id: String(i), type: 0, name: `c${i}` }));
  const { created, warnings } = await run();
  assert.equal(posts('stickers').length + posts('emojis').length, 0);
  assert.equal(created.channels, 1);
  assert.ok(warnings.some((text) => text.includes('Lottie')));
  assert.ok(warnings.some((text) => text.includes('limite de 500 canais')));
});

test('aborta com servidor trocado, state de outro servidor ou bot sem Administrador', async (t) => {
  const wrong = setup(t);
  await assert.rejects(wrong.run({ oldGuildId: '1' }), /OLD_GUILD_ID/);
  await assert.rejects(wrong.run({ oldGuildId: OLD, newGuildId: OLD }), /próprio servidor novo/);
  writeJson(join(wrong.dataDir, 'state.json'), { newGuildId: '9' });
  await assert.rejects(wrong.run(), /outro servidor novo/);
  assert.deepEqual(wrong.rest.calls, []);

  const weak = setup(t);
  weak.server.roles[1].permissions = '1024';
  await assert.rejects(weak.run(), /Administrador/);
  assert.deepEqual(weak.writes(), []);
});

test('exportação incompleta é avisada', async (t) => {
  const { run } = setup(t, { report: { complete: false } });
  const { warnings } = await run({ apply: false });
  assert.match(warnings[0], /INCOMPLETA/);
});
