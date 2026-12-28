import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { Routes } from 'discord.js';
import { channelPermissions, check } from '../src/check.js';
import { apiError, fakeRest, guildExport, ids, NEW, OLD } from './fixtures.js';

const { channels, roles } = guildExport;

function setup({ flags = (1 << 19) | (1 << 15), botRoles = [ids.admin], gateway = channels, login, routes = {} } = {}) {
  const client = new EventEmitter();
  client.login = login ?? (async () => {
    client.emit('raw', { t: 'GUILD_CREATE', d: { id: NEW, channels: [] } });
    client.emit('raw', { t: 'GUILD_CREATE', d: { id: OLD, channels: gateway } });
  });
  client.destroy = async () => { client.destroyed = true; };
  const rest = fakeRest({
    [`GET /guilds/${OLD}`]: guildExport.guild,
    [`GET /guilds/${NEW}`]: { id: NEW },
    'GET /applications/@me': { flags },
    [`GET /guilds/${OLD}/channels`]: channels,
    [`GET /guilds/${OLD}/roles`]: roles,
    [`GET ${Routes.user()}`]: { id: ids.bot },
    [`GET /guilds/${OLD}/members/${ids.bot}`]: { user: { id: ids.bot }, roles: botRoles },
    ...routes,
  });
  return { client, rest, token: 'falso', oldGuildId: OLD, newGuildId: NEW };
}

test('administrador que vê tudo não tem pendências e só usa GET', async () => {
  const options = setup();
  assert.deepEqual(await check({ ...options, members: true }), { hiddenChannels: [], warnings: [] });
  assert.ok(options.rest.calls.every(({ method }) => method === 'GET'));
  assert.ok(options.client.destroyed);
});

test('acha canal oculto pela flag e por só existir no Gateway', async () => {
  const gateway = [...channels.slice(1), { ...channels[0], flags: 1 << 17 }, { id: '9', name: 'secreto', type: 0 }];
  const { hiddenChannels } = await check(setup({ gateway }));
  assert.deepEqual(hiddenChannels.map(({ id }) => id), [channels[0].id, '9']);
});

test('erro claro para servidor ausente, intent desligada e login recusado', async () => {
  const missing = { [`GET /guilds/${NEW}`]: () => { throw apiError(404); } };
  await assert.rejects(check(setup({ routes: missing })), /servidor novo/);
  await assert.rejects(check(setup({ flags: 0 })), /Message Content/);
  await assert.rejects(check({ ...setup({ flags: 1 << 18 }), members: true }), /Server Members/);
  const refused = setup({ login: async () => { throw new Error('recusado'); } });
  await assert.rejects(check(refused), /recusado/);
  assert.ok(refused.client.destroyed);
});

test('avisa a permissão que falta em cada tipo de canal', async () => {
  const { warnings } = await check(setup({ botRoles: [] }));
  assert.equal(warnings.length, channels.length - 1);
  assert.match(warnings.find((text) => text.includes('Voz')), /falta READ_MESSAGE_HISTORY, CONNECT$/);
  assert.match(warnings.find((text) => text.includes('dúvidas')), /falta READ_MESSAGE_HISTORY, MANAGE_THREADS$/);
});

test('overwrites: everyone, depois cargos, depois membro', () => {
  const context = { guildId: 'g', roles: [{ id: 'g', permissions: '1024' }, { id: 'r', permissions: '0' }], member: { user: { id: 'u' }, roles: ['r'] } };
  const view = (...permission_overwrites) => Boolean(channelPermissions({ permission_overwrites }, context) & 1024n);
  const everyone = { id: 'g', type: 0, allow: '0', deny: '1024' };
  const role = { id: 'r', type: 0, allow: '1024', deny: '0' };
  const member = { id: 'u', type: 1, allow: '0', deny: '1024' };
  assert.equal(view(), true);
  assert.equal(view(everyone), false);
  assert.equal(view(role, everyone), true);
  assert.equal(view(member, role, everyone), false);
  assert.equal(view(everyone, { ...role, id: 'outro' }), false);
});
