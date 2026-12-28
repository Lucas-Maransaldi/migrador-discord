import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { restoreMemberRoles } from '../src/member-roles.js';
import { writeJson } from '../src/store.js';
import { fakeRest, ids, NEW } from './fixtures.js';

const newRoles = { member: '501', admin: '502', channelMod: '503' };

function setup(t, { members, page }) {
  const dataDir = mkdtempSync(join(tmpdir(), 'member-roles-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  writeJson(join(dataDir, 'state.json'), { newGuildId: NEW, roles: { [ids.member]: newRoles.member, [ids.admin]: newRoles.admin, [ids.botRole]: newRoles.channelMod } });
  writeJson(join(dataDir, 'export', 'members.json'), members);
  const rest = fakeRest((method, route, options) => {
    if (method === 'PUT') return undefined;
    if (route === `/guilds/${NEW}/roles`) {
      return [
        { id: newRoles.member, name: 'Membro', permissions: '1024' },
        { id: newRoles.admin, name: 'Admin', permissions: '8' },
        { id: newRoles.channelMod, name: 'Mod do canal', permissions: '0' },
      ];
    }
    if (route === `/guilds/${NEW}/channels`) return [{ permission_overwrites: [{ id: newRoles.channelMod, type: 0, allow: '8192', deny: '0' }] }];
    if (route === `/guilds/${NEW}/members`) return page(options.query);
    throw new Error(`Rota inesperada: ${method} ${route}`);
  });
  const run = (apply) => restoreMemberRoles({ rest, newGuildId: NEW, dataDir, apply, log: () => {} });
  return { dataDir, rest, run, puts: () => rest.calls.filter(({ method }) => method !== 'GET').map(({ route }) => route) };
}

const ana = { id: ids.ana, name: 'Ana', roleIds: [ids.member, ids.admin, ids.botRole] };

test('devolve só cargos comuns que faltam; os de gestão ficam para concessão manual', async (t) => {
  const { run, puts } = setup(t, {
    members: [ana, { id: ids.bruno, name: 'Bruno', roleIds: [ids.member] }],
    page: () => [{ user: { id: ids.ana }, roles: [] }, { user: { id: ids.bruno }, roles: [newRoles.member] }, { user: { id: '7' }, roles: [] }],
  });
  const simulated = await run(false);
  assert.equal(simulated.added, 1);
  assert.deepEqual(puts(), []);

  const { manual } = await run(true);
  assert.deepEqual(puts(), [`/guilds/${NEW}/members/${ids.ana}/roles/${newRoles.member}`]);
  assert.equal(manual.length, 2);
  assert.match(manual.join(), /Admin.*Mod do canal/);
});

test('pagina os membros', async (t) => {
  const { run, rest } = setup(t, {
    members: [ana],
    page: (query) => (query.get('after') === '0'
      ? Array.from({ length: 1000 }, (_, i) => ({ user: { id: String(i + 1) }, roles: [] }))
      : [{ user: { id: ids.ana }, roles: [] }]),
  });
  assert.equal((await run(true)).added, 1);
  assert.deepEqual(rest.calls.filter(({ route }) => route.endsWith('/members')).map(({ options }) => options.query.get('after')), ['0', '1000']);
});

test('aborta se o state for de outro servidor', async (t) => {
  const { dataDir, rest, run } = setup(t, { members: [], page: () => [] });
  writeJson(join(dataDir, 'state.json'), { newGuildId: '9', roles: {} });
  await assert.rejects(run(true), /outro servidor novo/);
  assert.deepEqual(rest.calls, []);
});
