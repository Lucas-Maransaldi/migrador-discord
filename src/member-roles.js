import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { PermissionFlagsBits, Routes } from 'discord.js';
import { createRest, loadConfig } from './config.js';
import { createAttempt } from './restore.js';
import { readJson } from './store.js';

const PRIVILEGED = Object.entries(PermissionFlagsBits)
  .filter(([name]) => /^(Administrator|Manage|Kick|Ban|Moderate|MentionEveryone)/.test(name))
  .reduce((mask, [, bit]) => mask | bit, 0n);
const isPrivileged = (permissions) => (BigInt(permissions ?? 0) & PRIVILEGED) !== 0n;

export async function restoreMemberRoles({ rest, newGuildId, dataDir, apply = false, log = console.log }) {
  const state = readJson(join(dataDir, 'state.json'));
  if (state.newGuildId !== newGuildId) throw new Error('state.json pertence a outro servidor novo. Confira NEW_GUILD_ID');
  const exported = new Map(readJson(join(dataDir, 'export', 'members.json')).map((member) => [member.id, member]));

  const roles = new Map((await rest.get(Routes.guildRoles(newGuildId))).map((role) => [role.id, role]));
  const channels = await rest.get(Routes.guildChannels(newGuildId));
  // Um cargo comum no servidor ainda pode moderar um canal específico.
  const privileged = new Set([
    ...[...roles.values()].filter((role) => isPrivileged(role.permissions)).map(({ id }) => id),
    ...channels.flatMap((channel) => channel.permission_overwrites ?? []).filter(({ allow }) => isPrivileged(allow)).map(({ id }) => id),
  ]);

  const warnings = [];
  const manual = [];
  let added = 0;
  const attempt = createAttempt((text) => {
    warnings.push(text);
    log(`AVISO: ${text}`);
  });
  if (!apply) log('SIMULAÇÃO: nenhum cargo será dado. Use -- --apply para executar.');

  for (let after = '0'; ;) {
    const page = await rest.get(Routes.guildMembers(newGuildId), { query: new URLSearchParams({ limit: '1000', after }) });
    for (const { user, roles: owned } of page) {
      const member = exported.get(user.id);
      for (const oldRoleId of member?.roleIds ?? []) {
        const role = roles.get(state.roles[oldRoleId]);
        if (!role || role.id === newGuildId || role.managed || owned.includes(role.id)) continue;
        const label = `cargo "${role.name}" para ${member.name} (${member.id})`;
        if (privileged.has(role.id)) {
          manual.push(label);
          continue;
        }
        if (apply) {
          const done = await attempt(label, async () => {
            await rest.put(Routes.guildMemberRole(newGuildId, user.id, role.id));
            return true;
          });
          if (!done) continue;
        }
        added++;
        log(`${apply ? 'Dado' : 'Daria'}: ${label}`);
      }
    }
    if (page.length < 1000) break;
    after = page.reduce((max, { user }) => (BigInt(user.id) > BigInt(max) ? user.id : max), after);
  }

  if (manual.length) log(`Cargos de gestão ou moderação, para conceder à mão se ainda fizerem sentido:\n${manual.map((item) => `- ${item}`).join('\n')}`);
  log(`${apply ? 'Dados' : 'Seriam dados'}: ${added} cargos. Para conceder à mão: ${manual.length}. Falhas: ${warnings.length}.`);
  return { added, manual, warnings };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
    const { token, ...config } = loadConfig();
    await restoreMemberRoles({ ...config, rest: createRest(token), apply: values.apply });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
