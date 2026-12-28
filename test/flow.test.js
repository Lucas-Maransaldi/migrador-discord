// Fluxo completo contra um Discord falso com estado: exportar, recriar, reinserir, repetir.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { exportGuild } from '../src/export.js';
import { restoreMemberRoles } from '../src/member-roles.js';
import { reinsertMessages } from '../src/messages.js';
import { restore } from '../src/restore.js';
import { apiError, fakeRest, guildExport, ids, messages, NEW, OLD, users } from './fixtures.js';

function fakeDiscord() {
  let next = 200000000000000000n;
  const newId = () => String(++next);
  const bot = newId();
  const botRole = { id: newId(), name: 'Migrador', position: 1, permissions: '8', managed: true };
  const fresh = {
    guild: { id: NEW, name: 'Novo', features: [], premium_tier: 0, verification_level: 0 },
    roles: [{ id: NEW, name: '@everyone', position: 0, permissions: '0' }, botRole],
    channels: [], threads: [], emojis: [], stickers: [], webhooks: [], messages: [], memberRoles: [],
  };
  const history = {
    [ids.general]: Object.values(messages),
    [ids.forumPost]: [{ ...messages.plain, id: ids.forumPost, channel_id: ids.forumPost, content: 'Alguém ajuda?' }],
  };
  const old = guildExport;
  const add = (list, item) => list.push(item) && item;
  const find = (list, id) => list.find((item) => item.id === id) ?? (() => { throw apiError(404, 10003); })();

  const rest = fakeRest((method, route, { body = {}, query = new URLSearchParams() }) => {
    const parts = route.split('/').slice(1);
    const [kind, id, sub, ...more] = parts;
    const after = BigInt(query.get('after') ?? 0);
    if (route === '/users/@me') return { id: bot };

    if (method === 'GET' && kind === 'guilds' && id === OLD) {
      if (!sub) return structuredClone(old.guild);
      if (sub === 'threads') return { threads: [], members: [] };
      if (sub === 'members') return after ? [] : [{ user: users.ana, nick: null, roles: [ids.member, ids.admin] }];
      if (sub in old) return structuredClone(old[sub]);
      throw apiError(404);
    }
    const oldChannel = old.channels.find((channel) => channel.id === id) ?? old.threads.find((thread) => thread.id === id);
    if (oldChannel) {
      assert.equal(method, 'GET', 'nenhuma escrita no servidor antigo');
      if (sub === 'threads') {
        const wanted = more.at(-1) === 'private' ? [12] : [11];
        return { threads: structuredClone(old.threads.filter((thread) => thread.parent_id === id && wanted.includes(thread.type))), has_more: false };
      }
      return structuredClone((history[id] ?? []).filter((message) => BigInt(message.id) > after).slice(0, 5).reverse());
    }

    if (kind === 'guilds') {
      assert.equal(id, NEW);
      if (!sub) return method === 'PATCH' ? Object.assign(fresh.guild, body) : { ...fresh.guild };
      if (sub === 'threads') return { threads: fresh.threads.filter((thread) => !thread.thread_metadata.archived) };
      if (sub === 'members' && more.length === 1) return { user: { id: bot }, roles: [botRole.id] };
      if (sub === 'members' && method === 'PUT') return add(fresh.memberRoles, more[2]);
      if (sub === 'members') return [{ user: users.ana, roles: [] }];
      if (method === 'GET') return structuredClone(fresh[sub]);
      if (method === 'PATCH' && Array.isArray(body)) return body.forEach((item) => Object.assign(find(fresh[sub], item.id), item));
      if (method === 'PATCH') return Object.assign(find(fresh[sub], more[0]), body);
      if (body.type === 15) assert.ok(fresh.guild.features.includes('COMMUNITY'));
      const tags = body.available_tags?.map((tag) => ({ ...tag, id: newId() }));
      return structuredClone(add(fresh[sub], { position: 1, ...body, id: newId(), guild_id: NEW, ...(tags && { available_tags: tags }) }));
    }
    if (kind === 'webhooks') {
      const hook = find(fresh.webhooks, id);
      assert.deepEqual(body.allowed_mentions, { parse: [] });
      const messageId = newId();
      let target = query.get('thread_id') ?? hook.channel_id;
      if (body.thread_name) {
        target = messageId;
        add(fresh.threads, { id: messageId, type: 11, name: body.thread_name, applied_tags: body.applied_tags, parent_id: hook.channel_id, guild_id: NEW, thread_metadata: { archived: false, locked: false } });
      }
      return add(fresh.messages, { id: messageId, channel_id: target, type: 0, webhook_id: id, content: body.content ?? '', author: { username: body.username } });
    }
    assert.equal(kind, 'channels');
    if (sub === 'webhooks') {
      return method === 'GET' ? fresh.webhooks.filter((hook) => hook.channel_id === id) : add(fresh.webhooks, { id: newId(), token: 'segredo', channel_id: id, ...body });
    }
    if (sub === 'messages' && method === 'GET') return fresh.messages.filter((message) => message.channel_id === id && BigInt(message.id) > after);
    if (sub === 'threads' && method === 'GET') return { threads: fresh.threads.filter((thread) => thread.parent_id === id && thread.thread_metadata.archived) };
    if (method === 'POST') {
      return add(fresh.threads, { id: sub === 'messages' ? more[0] : newId(), type: 11, ...body, parent_id: id, guild_id: NEW, thread_metadata: { archived: false, locked: false } });
    }
    const thread = find(fresh.threads, id);
    if (method === 'PATCH') Object.assign(thread.thread_metadata, body);
    return thread;
  });
  return { rest, fresh };
}

test('exporta, recria e reinsere sem duplicar', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'migracao-fluxo-'));
  const { rest, fresh } = fakeDiscord();
  const base = { rest, dataDir, oldGuildId: OLD, newGuildId: NEW, log: () => {} };
  const download = async (_url, path) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'PNG!');
  };

  const report = await exportGuild({ ...base, rest: { get: rest.get }, members: true, download });
  assert.equal(report.complete, true, report.warnings.join('\n'));
  const folder = join(dataDir, 'export', 'channels', 'Comunidade');
  assert.ok(readdirSync(folder).includes(`geral--${ids.general}.md`));
  assert.match(readFileSync(join(folder, `geral--${ids.general}.md`), 'utf8'), /Fechado, sexta às 10h\./);

  const writes = () => rest.calls.filter(({ method }) => method !== 'GET').length;
  await restore(base);
  assert.equal(writes(), 0, 'a simulação não escreve');

  await restore({ ...base, apply: true });
  assert.equal(fresh.guild.name, 'Servidor Antigo');
  assert.equal(fresh.channels.length, guildExport.channels.length);
  assert.deepEqual(fresh.roles.map(({ name }) => name).sort(), ['@everyone', 'Admin', 'Membro', 'Migrador']);

  const first = await reinsertMessages({ ...base, apply: true, retryDelay: 0 });
  assert.deepEqual(first.problems, []);
  // Todas menos a de sistema, mais o post do fórum.
  assert.equal(first.sent, Object.keys(messages).length);
  const post = fresh.threads.find(({ name }) => name === 'Como instalo?');
  assert.equal(post.applied_tags.length, 1);
  assert.equal(post.thread_metadata.archived, true);
  const total = fresh.messages.length;

  const counts = () => [fresh.roles, fresh.channels, fresh.threads, fresh.messages, fresh.webhooks].map(({ length }) => length);
  const before = counts();
  await restore({ ...base, apply: true });
  await reinsertMessages({ ...base, apply: true, retryDelay: 0 });
  assert.deepEqual(counts(), before, 'repetir não duplica');

  await restoreMemberRoles({ ...base, apply: true });
  assert.deepEqual(fresh.memberRoles, [fresh.roles.find(({ name }) => name === 'Membro').id], 'Admin fica para concessão manual');

  // Canal apagado à mão no servidor novo: volta com as mensagens e as threads.
  const gone = fresh.channels.findIndex(({ id }) => id === fresh.webhooks[0].channel_id);
  const [{ id: goneId, name }] = fresh.channels.splice(gone, 1);
  const lost = (list, key) => list.filter((item) => item[key] === goneId).length;
  const lostThreads = fresh.threads.filter((thread) => thread.parent_id === goneId).map(({ id }) => id);
  const lostMessages = fresh.messages.filter((message) => [goneId, ...lostThreads].includes(message.channel_id)).length;
  assert.ok(lost(fresh.webhooks, 'channel_id') && lostMessages);
  fresh.threads = fresh.threads.filter((thread) => thread.parent_id !== goneId);
  await restore({ ...base, apply: true });
  await reinsertMessages({ ...base, apply: true, retryDelay: 0 });
  assert.ok(fresh.channels.some((channel) => channel.name === name && channel.id !== goneId));
  assert.equal(fresh.messages.length, total + lostMessages);
});
