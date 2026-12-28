// Dados fictícios. IDs terminam em números curtos para facilitar a leitura.
const id = (n) => String(100000000000000000n + BigInt(n));

export const OLD = id(1);
export const NEW = id(2);
export const ids = {
  admin: id(10), member: id(11), botRole: id(12),
  category: id(20), general: id(21), generalTwin: id(22), voice: id(23), news: id(24), forum: id(25), rules: id(26),
  privateThread: id(30), forumPost: id(31), messageThread: id(105),
  tag: id(40), emoji: id(50), sticker: id(51),
  ana: id(60), bruno: id(61), bot: id(62),
};

const role = (rid, name, position, extra = {}) => ({
  id: rid, name, position, permissions: '1024', color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false, mentionable: false, managed: false, icon: null, unicode_emoji: null, ...extra,
});
const channel = (cid, type, name, position, extra = {}) => ({
  id: cid, guild_id: OLD, type, name, position, parent_id: ids.category, permission_overwrites: [], flags: 0, ...extra,
});
const thread = (tid, type, name, parent, extra = {}) => ({
  id: tid, guild_id: OLD, type, name, parent_id: parent, owner_id: ids.ana,
  thread_metadata: { archived: true, locked: false, auto_archive_duration: 1440, archive_timestamp: '2024-04-01T12:00:00.000000+00:00' }, ...extra,
});

export const users = {
  ana: { id: ids.ana, username: 'ana', global_name: 'Ana', avatar: 'abc' },
  bruno: { id: ids.bruno, username: 'bruno', global_name: 'Bruno', avatar: null },
};

export const guildExport = {
  exportedAt: '2026-12-28T12:00:00.000Z',
  guild: {
    id: OLD, name: 'Servidor Antigo', icon: 'icone', features: ['COMMUNITY'], premium_tier: 0, owner_id: id(99),
    verification_level: 1, explicit_content_filter: 2, default_message_notifications: 1,
    afk_channel_id: ids.voice, afk_timeout: 300, system_channel_id: ids.general, system_channel_flags: 0,
    rules_channel_id: ids.rules, public_updates_channel_id: ids.general, preferred_locale: 'pt-BR',
  },
  roles: [
    role(OLD, '@everyone', 0),
    role(ids.member, 'Membro', 1, { color: 3447003, colors: { primary_color: 3447003, secondary_color: 1, tertiary_color: null }, hoist: true }),
    role(ids.botRole, 'Outro Bot', 2, { managed: true, tags: { bot_id: id(98) } }),
    role(ids.admin, 'Admin', 3, { permissions: '8' }),
  ],
  channels: [
    channel(ids.category, 4, 'Comunidade', 0, { parent_id: null }),
    channel(ids.general, 0, 'geral', 0, {
      topic: 'Conversa livre', nsfw: false, rate_limit_per_user: 0,
      permission_overwrites: [
        { id: OLD, type: 0, allow: '0', deny: '2048' },
        { id: ids.member, type: 0, allow: '2048', deny: '0' },
        { id: ids.botRole, type: 0, allow: '2048', deny: '0' },
        { id: ids.ana, type: 1, allow: '1024', deny: '0' },
      ],
    }),
    channel(ids.generalTwin, 0, 'geral', 1, { parent_id: null }),
    channel(ids.voice, 2, 'Voz', 2, { bitrate: 128000, user_limit: 5 }),
    channel(ids.news, 5, 'novidades', 3),
    channel(ids.forum, 15, 'dúvidas', 4, {
      topic: 'Pergunte aqui', default_forum_layout: 1, default_sort_order: null, default_reaction_emoji: null,
      available_tags: [{ id: ids.tag, name: 'Resolvido', moderated: false, emoji_id: null, emoji_name: '✅' }],
    }),
    channel(ids.rules, 0, 'regras', 5),
  ],
  threads: [
    thread(ids.privateThread, 12, 'conversa privada', ids.general),
    thread(ids.messageThread, 11, 'a partir da mensagem', ids.general),
    thread(ids.forumPost, 11, 'Como instalo?', ids.forum, { applied_tags: [ids.tag] }),
  ],
  emojis: [{ id: ids.emoji, name: 'festa', animated: false, roles: [], managed: false, available: true }],
  stickers: [{ id: ids.sticker, name: 'oi', description: '', tags: 'wave', format_type: 1, available: true }],
  extras: { onboarding: null, welcomeScreen: null, autoModeration: [], events: [], soundboard: { items: [] } },
};

const message = (n, extra = {}) => ({
  id: id(n), channel_id: ids.general, type: 0, author: users.ana, content: '', timestamp: '2024-03-10T14:32:00.000000+00:00',
  edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [],
  components: [], pinned: false, flags: 0, ...extra,
});

const plain = message(100, { author: users.bruno, content: 'vamos marcar?' });
export const messages = {
  plain,
  reply: message(101, { type: 19, content: 'Fechado, sexta às 10h.', message_reference: { type: 0, message_id: plain.id, channel_id: ids.general, guild_id: OLD }, referenced_message: plain, reactions: [{ count: 3, emoji: { id: null, name: '👍' } }] }),
  forwarded: message(102, { message_reference: { type: 1, message_id: id(900), channel_id: ids.news, guild_id: OLD }, message_snapshots: [{ message: { type: 0, content: 'texto encaminhado', embeds: [], attachments: [], timestamp: '2024-03-09T10:00:00.000000+00:00' } }] }),
  attachment: message(103, { attachments: [{ id: id(700), filename: 'planta baixa.png', size: 4, content_type: 'image/png', url: 'https://cdn.discordapp.com/attachments/1/700/planta.png?ex=1&is=1&hm=1' }] }),
  embed: message(104, { embeds: [{ type: 'rich', title: 'Aviso', url: 'https://example.com', description: 'Descrição', fields: [{ name: 'Campo', value: 'Valor', inline: false }] }] }),
  withThread: message(105, { content: 'esta mensagem abriu uma thread' }),
  poll: message(106, { poll: { question: { text: 'Qual dia?' }, answers: [{ answer_id: 1, poll_media: { text: 'Sexta' } }, { answer_id: 2, poll_media: { text: 'Sábado' } }], results: { is_finalized: true, answer_counts: [{ id: 1, count: 2, me_voted: false }] } } }),
  components: message(107, { flags: 1 << 15, components: [{ type: 17, components: [{ type: 10, content: 'texto em componente' }] }] }),
  system: message(108, { type: 7 }),
  long: message(109, { content: 'palavra '.repeat(450).trim() }),
  mentions: message(110, { content: `Oi <@${ids.bruno}>, veja <#${ids.news}> <@&${ids.member}> <:festa:${ids.emoji}> https://discord.com/channels/${OLD}/${ids.general}/${plain.id}`, mentions: [users.bruno] }),
  deletedReply: message(111, { type: 19, content: 'respondi algo apagado', referenced_message: null }),
};

/**
 * REST falso. `routes`: { 'GET /guilds/1': valor | (options) => valor } ou (method, route, options) => valor.
 * Chamadas ficam em `rest.calls`: [{ method, route, options }]. Rota ausente lança erro com status 404.
 * Para simular erro da API, lance `apiError(status, code)`.
 */
export function fakeRest(routes = {}) {
  const calls = [];
  const call = (method) => async (route, options = {}) => {
    calls.push({ method, route, options });
    if (typeof routes === 'function') return routes(method, route, options);
    const key = `${method} ${route}`;
    if (!(key in routes)) throw apiError(404, 0, `Rota falsa ausente: ${key}`);
    return structuredClone(typeof routes[key] === 'function' ? await routes[key](options) : routes[key]);
  };
  return { calls, get: call('GET'), post: call('POST'), put: call('PUT'), patch: call('PATCH'), delete: call('DELETE') };
}

export const apiError = (status, code = 0, text = `HTTP ${status}`) => Object.assign(new Error(text), { status, code });
