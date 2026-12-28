import { parseArgs } from 'node:util';
import { Client, GatewayIntentBits, PermissionFlagsBits as P, Routes } from 'discord.js';
import { createRest, loadConfig, readOnly } from './config.js';

const GATEWAY_TIMEOUT = 30_000;
const CHANNEL_OBFUSCATED = 1 << 17;

const NEEDED = {
  VIEW_CHANNEL: () => P.ViewChannel,
  READ_MESSAGE_HISTORY: () => P.ReadMessageHistory,
  CONNECT: (type) => [2, 13].includes(type) && P.Connect,
  MANAGE_THREADS: (type) => [0, 5, 15, 16].includes(type) && P.ManageThreads,
};

export function channelPermissions(channel, { guildId, roles, member }) {
  const own = roles.filter((role) => role.id === guildId || member.roles.includes(role.id));
  let permissions = own.reduce((sum, role) => sum | BigInt(role.permissions), 0n);
  if (permissions & P.Administrator) return ~0n;
  const overwrites = channel.permission_overwrites ?? [];
  const apply = (list) => {
    const join = (key) => list.reduce((sum, item) => sum | BigInt(item[key]), 0n);
    permissions = (permissions & ~join('deny')) | join('allow');
  };
  apply(overwrites.filter(({ id }) => id === guildId));
  apply(overwrites.filter(({ id, type }) => Number(type) === 0 && id !== guildId && member.roles.includes(id)));
  apply(overwrites.filter(({ id, type }) => Number(type) === 1 && id === member.user.id));
  return permissions;
}

/** Só o Gateway informa os canais que o bot não pode ver. */
async function gatewayChannels(client, token, guildId) {
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('O Gateway não enviou os dados do servidor antigo em 30 s. Tente de novo.')), GATEWAY_TIMEOUT);
      client.on('error', reject);
      client.on('raw', ({ t, d }) => {
        if (t === 'GUILD_CREATE' && d.id === guildId && !d.unavailable) resolve(d.channels);
      });
      client.login(token).catch(reject);
    });
  } finally {
    clearTimeout(timer);
    await client.destroy();
  }
}

/** Lança erro no que impede a exportação; devolve o que `--allow-incomplete` pode aceitar. */
export async function check({ rest, token, oldGuildId, newGuildId, members = false, client = new Client({ intents: [GatewayIntentBits.Guilds] }) }) {
  for (const [label, id] of [['antigo', oldGuildId], ['novo', newGuildId]]) {
    try {
      await rest.get(Routes.guild(id));
    } catch (error) {
      if (![403, 404].includes(error.status)) throw error;
      throw new Error(`O bot não está no servidor ${label} (${id}). Confira o ID e instale o bot.`, { cause: error });
    }
  }

  const { flags = 0 } = await rest.get(Routes.currentApplication());
  const missing = [];
  if (!(flags & ((1 << 18) | (1 << 19)))) missing.push('Message Content');
  if (members && !(flags & ((1 << 14) | (1 << 15)))) missing.push('Server Members');
  if (missing.length) throw new Error(`Ligue no portal, em Bot > Privileged Gateway Intents: ${missing.join(' e ')}`);

  const fromGateway = await gatewayChannels(client, token, oldGuildId);
  const channels = await rest.get(Routes.guildChannels(oldGuildId));
  const visible = new Set(channels.map(({ id }) => id));
  const hiddenChannels = fromGateway
    .filter(({ id, flags = 0 }) => flags & CHANNEL_OBFUSCATED || !visible.has(id))
    .map(({ id, name, type }) => ({ id, name, type }));

  const roles = await rest.get(Routes.guildRoles(oldGuildId));
  const { id: botId } = await rest.get(Routes.user());
  const member = await rest.get(Routes.guildMember(oldGuildId, botId));
  const warnings = [];
  for (const channel of channels) {
    if (channel.type === 4) continue;
    const permissions = channelPermissions(channel, { guildId: oldGuildId, roles, member });
    const lacking = Object.keys(NEEDED).filter((name) => {
      const bit = NEEDED[name](channel.type);
      return bit && !(permissions & bit);
    });
    if (lacking.length) warnings.push(`Canal ${channel.name} (${channel.id}): falta ${lacking.join(', ')}`);
  }
  return { hiddenChannels, warnings };
}

export const describeProblems = ({ hiddenChannels, warnings }) =>
  [...hiddenChannels.map(({ id, name }) => `Canal oculto para o bot: ${name ?? 'sem nome'} (${id})`), ...warnings];

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { members: { type: 'boolean' } } });
    const config = loadConfig();
    const problems = describeProblems(await check({ ...config, ...values, rest: readOnly(createRest(config.token)) }));
    if (problems.length) throw new Error(`A cópia ficaria incompleta:\n${problems.join('\n')}`);
    console.log('Tudo certo: o bot vê todos os canais do servidor antigo.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
