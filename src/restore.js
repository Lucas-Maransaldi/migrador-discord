import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { PermissionFlagsBits, Routes } from 'discord.js';
import { createRest, loadConfig } from './config.js';
import { readJson, writeJson } from './store.js';

const CATEGORY = 4;
const PLAIN_TYPES = [0, 2];
const COMMUNITY_TYPES = [5, 13, 15, 16];
const OBFUSCATED = 1 << 17;
const REQUIRE_TAG = 1 << 4;
// HIDE_MEDIA_DOWNLOAD_OPTIONS e IS_SPOILER_CHANNEL; as demais flags não são configuráveis.
const SETTABLE_FLAGS = (1 << 15) | (1 << 21);
const LOTTIE = 3;
const EMOJI_SLOTS = [50, 100, 150, 250];
const STICKER_SLOTS = [5, 15, 30, 60];
const BITRATES = [96000, 128000, 256000, 384000];
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const CHANNEL_FIELDS = [
  'user_limit', 'rate_limit_per_user', 'nsfw', 'rtc_region', 'video_quality_mode', 'default_auto_archive_duration',
  'default_sort_order', 'default_forum_layout', 'default_thread_rate_limit_per_user',
];

const byId = (a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1);
const byPosition = (a, b) => a.position - b.position || byId(a, b);
// Em cargos com a mesma posição, o de ID menor fica acima.
const byRank = (a, b) => a.position - b.position || byId(b, a);
const index = (items) => new Map(items.map((item) => [item.id, item]));

/** Relata a falha de um item e segue. Aborta em 401, em 403 repetidos e em erros que não vieram da API, como queda de rede. */
export function createAttempt(warn) {
  let forbidden = 0;
  return async (label, action) => {
    try {
      const result = await action();
      forbidden = 0;
      return result;
    } catch (error) {
      forbidden = error.status === 403 ? forbidden + 1 : 0;
      if (!error.status || error.status === 401 || forbidden === 3) throw error;
      warn(`Falha em ${label}: ${error.message}`);
    }
  };
}

function simulated(rest) {
  let count = 0;
  return {
    get: (route, options) => rest.get(route, options),
    post: async (_route, { body }) => ({
      ...body,
      id: `simulado-${++count}`,
      available_tags: body.available_tags?.map((tag, i) => ({ ...tag, id: `simulado-${count}-${i}` })),
    }),
    patch: async (_route, { body }) => body,
  };
}

export async function restore({ rest, oldGuildId, newGuildId, dataDir, apply = false, log = console.log }) {
  const dump = readJson(join(dataDir, 'export', 'guild.json'));
  if (dump.guild.id !== oldGuildId) throw new Error('export/guild.json não é do servidor configurado em OLD_GUILD_ID');
  if (dump.guild.id === newGuildId) throw new Error('export/guild.json é do próprio servidor novo');

  const statePath = join(dataDir, 'state.json');
  const state = { newGuildId, roles: {}, channels: {}, threads: {}, tags: {}, emojis: {}, stickers: {}, webhooks: {}, ...readJson(statePath, {}) };
  if (state.newGuildId !== newGuildId) throw new Error('state.json pertence a outro servidor novo. Confira NEW_GUILD_ID');

  const warnings = [];
  const created = { roles: 0, channels: 0, emojis: 0, stickers: 0 };
  const warn = (text) => {
    warnings.push(text);
    log(`AVISO: ${text}`);
  };
  const attempt = createAttempt(warn);
  const api = apply ? rest : simulated(rest);
  const save = () => apply && writeJson(statePath, state);

  const guild = await api.get(Routes.guild(newGuildId));
  const me = await api.get(Routes.user());
  const member = await api.get(Routes.guildMember(newGuildId, me.id));
  const current = {
    roles: index(await api.get(Routes.guildRoles(newGuildId))),
    channels: index(await api.get(Routes.guildChannels(newGuildId))),
    emojis: index(await api.get(Routes.guildEmojis(newGuildId))),
    stickers: index(await api.get(Routes.guildStickers(newGuildId))),
  };
  const isAdmin = [newGuildId, ...member.roles].some((id) => BigInt(current.roles.get(id)?.permissions ?? 0) & PermissionFlagsBits.Administrator);
  if (!isAdmin) throw new Error('O bot precisa da permissão Administrador no servidor novo');

  log(apply ? 'Recriando a estrutura no servidor novo.' : 'SIMULAÇÃO: nada será criado. Use -- --apply para executar.');
  if (readJson(join(dataDir, 'export', 'report.json'), {}).complete !== true) {
    warn('*** A EXPORTAÇÃO ESTÁ INCOMPLETA. Canais ou mensagens podem estar faltando. Veja export/report.json ***');
  }
  save();

  const exists = (kind, label, old) => {
    if (!state[kind][old.id]) return false;
    if (current[kind].has(state[kind][old.id])) return true;
    warn(`${label} foi apagado no servidor novo e será recriado${kind === 'channels' ? '. Rode messages de novo para reinserir as mensagens dele' : ''}`);
    delete state[kind][old.id];
    if (kind === 'channels' && apply) {
      // As mensagens sumiram com o canal; sem isto, messages as daria como já enviadas.
      for (const { id } of [old, ...dump.threads.filter(({ parent_id }) => parent_id === old.id)]) {
        delete state.threads[id];
        delete state.webhooks[id];
        rmSync(join(dataDir, 'state-messages', `${id}.jsonl`), { force: true });
      }
    }
    return false;
  };

  const create = async (kind, label, old, route, options) => {
    const result = await attempt(label, () => api.post(route, options));
    if (!result) return;
    state[kind][old.id] = result.id;
    current[kind].set(result.id, result);
    old.available_tags?.forEach((tag, i) => {
      const tags = result.available_tags ?? [];
      const match = tags[i]?.name === tag.name ? tags[i] : tags.find(({ name }) => name === tag.name);
      if (match) state.tags[tag.id] = match.id;
      else warn(`Tag "${tag.name}" não foi criada em ${label}`);
    });
    save();
    created[kind]++;
    log(`${apply ? 'Criado' : 'Criaria'}: ${label}`);
  };

  const asset = (folder, id) => {
    let files = [];
    try {
      files = readdirSync(join(dataDir, 'export', 'assets', folder));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const file = files.find((name) => name.startsWith(`${id}.`) && MIME[extname(name).toLowerCase()]);
    if (!file) return;
    const ext = extname(file).toLowerCase();
    return { ext, mime: MIME[ext], data: readFileSync(join(dataDir, 'export', 'assets', folder, file)) };
  };
  const dataUri = ({ mime, data }) => `data:${mime};base64,${data.toString('base64')}`;

  // Cargos
  state.roles[oldGuildId] = newGuildId;
  const everyone = dump.roles.find(({ id }) => id === oldGuildId);
  await attempt('permissões de @everyone', () => api.patch(Routes.guildRole(newGuildId, newGuildId), { body: { permissions: everyone.permissions } }));
  save();

  for (const role of dump.roles.filter(({ id }) => id !== oldGuildId).sort(byRank).reverse()) {
    const label = `cargo "${role.name}"`;
    if (role.managed) {
      warn(`${label} é gerenciado por bot, integração ou boost e não pode ser recriado`);
      continue;
    }
    if (exists('roles', label, role)) continue;
    if (current.roles.size >= 250) {
      warn(`${label} não cabe no limite de 250 cargos`);
      continue;
    }
    const { name, permissions, hoist, mentionable } = role;
    const colors = role.colors ?? { primary_color: role.color };
    const body = { name, permissions, hoist, mentionable, colors };
    if (!guild.features.includes('ENHANCED_ROLE_COLORS')) {
      body.colors = { primary_color: colors.primary_color };
      if (colors.secondary_color != null) warn(`${label} perde o degradê`);
    }
    if (role.unicode_emoji && guild.features.includes('ROLE_ICONS')) body.unicode_emoji = role.unicode_emoji;
    else if (role.icon || role.unicode_emoji) warn(`${label} perde o ícone`);
    await create('roles', label, role, Routes.guildRoles(newGuildId), { body });
  }

  if (apply) {
    await attempt('ordem dos cargos', async () => {
      const all = (await api.get(Routes.guildRoles(newGuildId))).filter(({ id }) => id !== newGuildId).sort(byRank);
      const present = new Set(all.map(({ id }) => id));
      const ordered = dump.roles.filter(({ id }) => id !== oldGuildId && present.has(state.roles[id])).sort(byRank).map(({ id }) => state.roles[id]);
      const mapped = new Set(ordered);
      // A lista completa mantém o cargo do bot acima dos criados, mesmo quando as posições estão empatadas.
      const body = all.map(({ id }, i) => ({ id: mapped.has(id) ? ordered.shift() : id, position: i + 1 }));
      await api.patch(Routes.guildRoles(newGuildId), { body });
    });
  }

  const sendEmojis = async (emojis) => {
    for (const emoji of emojis) {
      const label = `emoji :${emoji.name}:`;
      if (exists('emojis', label, emoji)) continue;
      const used = [...current.emojis.values()].filter((other) => !other.managed && Boolean(other.animated) === Boolean(emoji.animated)).length;
      const image = asset('emojis', emoji.id);
      if (emoji.managed) warn(`${label} é gerenciado por uma integração e não pode ser recriado`);
      else if (used >= EMOJI_SLOTS[guild.premium_tier]) warn(`${label} não cabe no limite do servidor`);
      else if (!image) warn(`${label} está sem arquivo na exportação`);
      else {
        const roles = (emoji.roles ?? []).map((id) => state.roles[id]).filter(Boolean);
        if (roles.length < (emoji.roles ?? []).length) warn(`${label} perde a restrição a cargos não recriados`);
        // `animated` só existe na resposta; na simulação, ele vem daqui para a contagem do limite.
        await create('emojis', label, emoji, Routes.guildEmojis(newGuildId), { body: { name: emoji.name, image: dataUri(image), roles, ...(!apply && { animated: emoji.animated }) } });
      }
    }
  };

  // Canais
  const channels = dump.channels.filter((channel) => {
    const usable = [CATEGORY, ...PLAIN_TYPES, ...COMMUNITY_TYPES].includes(channel.type) && !(channel.flags & OBFUSCATED);
    if (!usable) warn(`Canal "${channel.name}" (${channel.id}) está oculto para o bot ou tem tipo sem suporte (${channel.type})`);
    return usable;
  }).sort(byPosition);

  // Só os emojis usados em fóruns vão antes: o limite de requisições de emojis é rígido e atrasaria os canais.
  const forumEmojis = new Set(channels.flatMap((channel) => [channel.default_reaction_emoji, ...(channel.available_tags ?? [])]).map((item) => item?.emoji_id));
  await sendEmojis(dump.emojis.filter(({ id }) => forumEmojis.has(id)));

  const mapEmoji = (item, label) => {
    if (!item.emoji_id) return { emoji_id: null, emoji_name: item.emoji_name };
    if (!state.emojis[item.emoji_id]) warn(`${label} perde um emoji que não foi recriado`);
    return { emoji_id: state.emojis[item.emoji_id] ?? null, emoji_name: null };
  };
  const overwritesOf = (channel) => channel.permission_overwrites.filter(({ type, id }) => type === 0 && state.roles[id])
    .map(({ id, type, allow, deny }) => ({ id: state.roles[id], type, allow, deny }));
  const maxBitrate = guild.features.includes('VIP_REGIONS') ? BITRATES[3] : BITRATES[guild.premium_tier];
  const roleNames = new Map(dump.roles.map(({ id, name }) => [id, name]));

  const createChannel = async (channel) => {
    const { type, name } = channel;
    const label = type === CATEGORY ? `categoria "${name}"` : `canal "${name}"`;
    const permission_overwrites = overwritesOf(channel);
    if (exists('channels', label, channel)) {
      const present = new Set(current.channels.get(state.channels[channel.id]).permission_overwrites?.map(({ id }) => id));
      const missing = permission_overwrites.filter(({ id, allow, deny }) => !present.has(id) && (allow !== '0' || deny !== '0'));
      if (missing.length) {
        warn(`${label} já existe sem as permissões de: ${missing.map(({ id }) => current.roles.get(id)?.name ?? id).join(', ')}. Confira à mão`);
      }
      return;
    }
    if (current.channels.size >= 500) return warn(`${label} não cabe no limite de 500 canais`);

    const dropped = channel.permission_overwrites.filter((item) => item.type !== 0 || !state.roles[item.id]);
    if (dropped.length) {
      warn(`${label} perde permissões específicas de: ${dropped.map((item) => (item.type === 0 ? `cargo ${roleNames.get(item.id) ?? item.id}` : `membro ${item.id}`)).join(', ')}`);
    }

    const body = { name, type, permission_overwrites };
    if (type !== CATEGORY) {
      for (const field of CHANNEL_FIELDS) if (channel[field] != null) body[field] = channel[field];
      if (channel.topic) body.topic = channel.topic.slice(0, 1024);
      if (channel.flags & SETTABLE_FLAGS) body.flags = channel.flags & SETTABLE_FLAGS;
      // Com a exigência ligada, o Discord recusaria os posts antigos sem tag.
      if (channel.flags & REQUIRE_TAG) warn(`${label} exigia tag nos posts; ligue essa opção à mão depois de reinserir as mensagens`);
      if (channel.bitrate) {
        body.bitrate = Math.min(channel.bitrate, type === 13 ? 64000 : maxBitrate);
        if (body.bitrate < channel.bitrate) warn(`${label} tem o bitrate reduzido de ${channel.bitrate} para ${body.bitrate}`);
      }
      if (channel.available_tags) {
        body.available_tags = channel.available_tags.map((tag) => ({ name: tag.name, moderated: tag.moderated, ...mapEmoji(tag, `Tag "${tag.name}"`) }));
      }
      if (channel.default_reaction_emoji) {
        const emoji = mapEmoji(channel.default_reaction_emoji, label);
        if (emoji.emoji_id || emoji.emoji_name) body.default_reaction_emoji = emoji;
      }
      if (channel.parent_id) {
        const parent = state.channels[channel.parent_id];
        const siblings = [...current.channels.values()].filter(({ parent_id }) => parent_id === parent).length;
        if (parent && siblings < 50) body.parent_id = parent;
        else warn(`${label} fica fora da categoria: ela ${parent ? 'já tem 50 canais' : 'não foi criada'}`);
      }
    }
    await create('channels', label, channel, Routes.guildChannels(newGuildId), { body });
  };

  const enableCommunity = async () => {
    const textChannel = async (oldId, name, permission_overwrites) => {
      const candidates = [current.channels.get(state.channels[oldId]), ...[...current.channels.values()].filter((channel) => channel.name === name)];
      const found = candidates.find((channel) => channel?.type === 0);
      if (found) return found.id;
      const channel = await api.post(Routes.guildChannels(newGuildId), { body: { name, type: 0, permission_overwrites } });
      current.channels.set(channel.id, channel);
      log(`${apply ? 'Criado' : 'Criaria'}: canal "${name}", exigido pela Comunidade`);
      return channel.id;
    };
    const rules_channel_id = await textChannel(dump.guild.rules_channel_id, 'regras', []);
    const public_updates_channel_id = await textChannel(dump.guild.public_updates_channel_id, 'atualizações', [
      { id: newGuildId, type: 0, allow: '0', deny: String(PermissionFlagsBits.ViewChannel) },
    ]);
    const updated = await api.patch(Routes.guild(newGuildId), {
      body: {
        features: [...guild.features, 'COMMUNITY'],
        rules_channel_id,
        public_updates_channel_id,
        verification_level: Math.max(1, guild.verification_level),
        explicit_content_filter: 2,
      },
    });
    guild.features = updated.features;
    log(apply ? 'Comunidade ativada' : 'Ativaria a Comunidade');
  };

  for (const channel of channels.filter(({ type }) => type === CATEGORY)) await createChannel(channel);
  for (const channel of channels.filter(({ type }) => PLAIN_TYPES.includes(type))) await createChannel(channel);
  const communityChannels = channels.filter(({ type }) => COMMUNITY_TYPES.includes(type));
  if (communityChannels.length && !guild.features.includes('COMMUNITY')) await attempt('ativação da Comunidade', enableCommunity);
  if (guild.features.includes('COMMUNITY')) {
    for (const channel of communityChannels) await createChannel(channel);
  } else if (communityChannels.length) {
    warn(`Sem Comunidade, não foram criados: ${communityChannels.map(({ name }) => name).join(', ')}`);
  }

  const mappedChannels = channels.filter(({ id }) => current.channels.has(state.channels[id]));
  for (const channel of mappedChannels) {
    const newId = state.channels[channel.id];
    // A criação aceita 1024 caracteres; a edição de fóruns, 4096.
    if (channel.topic?.length > 1024 && current.channels.get(newId).topic !== channel.topic) {
      await attempt(`tópico do canal "${channel.name}"`, () => api.patch(Routes.channel(newId), { body: { topic: channel.topic } }));
    }
  }
  if (mappedChannels.length) {
    const body = mappedChannels.map(({ id, position }) => ({ id: state.channels[id], position }));
    await attempt('ordem dos canais', () => api.patch(Routes.guildChannels(newGuildId), { body }));
  }

  // Emojis, stickers e servidor
  await sendEmojis(dump.emojis.filter(({ id }) => !forumEmojis.has(id)));
  for (const sticker of dump.stickers) {
    const label = `sticker "${sticker.name}"`;
    if (exists('stickers', label, sticker)) continue;
    const file = asset('stickers', sticker.id);
    if (sticker.format_type === LOTTIE) warn(`${label} é Lottie e só pode ser enviado a servidores verificados ou parceiros`);
    else if (current.stickers.size >= STICKER_SLOTS[guild.premium_tier]) warn(`${label} não cabe no limite do servidor`);
    else if (!file) warn(`${label} está sem arquivo na exportação`);
    else {
      await create('stickers', label, sticker, Routes.guildStickers(newGuildId), {
        body: { name: sticker.name, description: sticker.description ?? '', tags: sticker.tags },
        files: [{ key: 'file', name: `sticker${file.ext}`, data: file.data, contentType: file.mime }],
        appendToFormData: true,
      });
    }
  }

  const { name, afk_timeout, system_channel_flags } = dump.guild;
  const settings = { name, afk_timeout, system_channel_flags };
  for (const field of ['afk_channel_id', 'system_channel_id']) {
    if (!dump.guild[field]) continue;
    const newId = state.channels[dump.guild[field]];
    if (current.channels.has(newId)) settings[field] = newId;
    else warn(`${field === 'afk_channel_id' ? 'Canal AFK' : 'Canal de sistema'} não foi definido: o canal não foi recriado`);
  }
  await attempt('nome e canais do servidor', () => api.patch(Routes.guild(newGuildId), { body: settings }));
  if (dump.guild.icon) {
    const icon = asset('', 'icon');
    if (!icon) warn('Ícone do servidor está sem arquivo na exportação');
    else await attempt('ícone do servidor', () => api.patch(Routes.guild(newGuildId), { body: { icon: dataUri(icon) } }));
  }

  const mappedIds = new Set(Object.values(state.channels));
  const extra = [...current.channels.values()].filter(({ id }) => !mappedIds.has(id));
  if (extra.length) warn(`Canais do servidor novo que não vieram do antigo (nada foi apagado): ${extra.map((channel) => channel.name).join(', ')}`);

  log(`${apply ? 'Criados' : 'Seriam criados'}: ${created.roles} cargos, ${created.channels} canais, ${created.emojis} emojis e ${created.stickers} stickers. Avisos: ${warnings.length}.`);
  return { created, warnings };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { apply: { type: 'boolean' } } });
    const { token, ...config } = loadConfig();
    const rest = createRest(token);
    rest.on('rateLimited', ({ timeToReset }) => {
      if (timeToReset > 10_000) console.log(`Limite do Discord: aguardando ${Math.ceil(timeToReset / 1000)} s`);
    });
    await restore({ ...config, rest, apply: values.apply });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
