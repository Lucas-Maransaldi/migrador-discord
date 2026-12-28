const MAX_CONTENT = 2000;
const MAX_EMBED_TEXT = 6000;
// A documentação cita 20 MiB por arquivo e 25 por requisição, mas outra página oficial diz 10.
const MAX_GROUP_BYTES = 10 * 1024 * 1024;
export const FALLBACK_USERNAME = 'Membro';

const authorName = (user) => user?.global_name ?? user?.username ?? 'Desconhecido';

/** names: { users, roles, channels }, cada um Map id antigo -> nome */
export function remapContent(text, state, names) {
  const newChannel = (id) => state.channels[id] ?? state.threads[id];
  return (text ?? '')
    .replace(/https:\/\/(?:\w+\.)?discord(?:app)?\.com\/channels\/\d+\/(\d+)(?:\/\d+)*/g, (link, id) =>
      newChannel(id) ? `https://discord.com/channels/${state.newGuildId}/${newChannel(id)}` : link)
    .replace(/<#(\d+)>/g, (_, id) => (newChannel(id) ? `<#${newChannel(id)}>` : `#${names.channels?.get(id) ?? id}`))
    .replace(/<@&(\d+)>/g, (_, id) => (state.roles[id] ? `<@&${state.roles[id]}>` : `@${names.roles?.get(id) ?? id}`))
    .replace(/<@!?(\d+)>/g, (_, id) => `@${names.users?.get(id) ?? id}`)
    .replace(/<(a?):(\w+):(\d+)>/g, (_, animated, name, id) =>
      state.emojis[id] ? `<${animated}:${name}:${state.emojis[id]}>` : `:${name}:`);
}

export const missingFilesNote = (attachments) =>
  `[anexo não reinserido: ${attachments.map((file) => file.filename).join(', ')}]`.slice(0, MAX_CONTENT);

/** ctx: { state, names, anonymous }. Com anonymous, o nome do autor vai no texto, não no username. */
export function toWebhookPayloads(message, ctx) {
  const remap = (text, source) => remapContent(text, ctx.state, {
    ...ctx.names,
    users: new Map((source.mentions ?? []).map((user) => [user.id, authorName(user)])),
  });
  const name = authorName(message.author);
  const anonymous = ctx.anonymous || name === FALLBACK_USERNAME;
  const snapshots = (message.message_snapshots ?? []).map((snapshot) => snapshot.message);
  const all = [message, ...snapshots];

  const text = [
    `-# <t:${Math.floor(Date.parse(message.timestamp) / 1000)}:f>${anonymous ? ` · **${name}**` : ''}`,
    replyQuote(message, remap),
    remap(message.content, message),
    ...snapshots.flatMap((snapshot) => ['*Encaminhada:*', remap(snapshot.content, snapshot)]),
    ...all.flatMap((source) => componentTexts(source.components).map((part) => remap(part, source))),
    ...all.flatMap((source) => source.sticker_items ?? []).map((sticker) => `[figurinha: ${sticker.name}]`),
    pollText(message.poll),
    reactionsText(message.reactions, ctx.state),
  ].filter(Boolean).join('\n');

  const payloads = splitContent(text).map((content) => ({ body: { content }, attachments: [] }));

  const embeds = all.flatMap((source) =>
    (source.embeds ?? []).filter((embed) => embed.type === 'rich').map((embed) => cleanEmbed(embed, (value) => remap(value, source))));
  group(embeds, embedLength, MAX_EMBED_TEXT).forEach((items, index) => {
    if (index === 0) payloads.at(-1).body.embeds = items;
    else payloads.push({ body: { embeds: items }, attachments: [] });
  });

  const attachments = all.flatMap((source) => source.attachments ?? []);
  group(attachments, (file) => file.size, MAX_GROUP_BYTES).forEach((items, index) => {
    const last = payloads.at(-1);
    // Reserva espaço para o aviso, caso a API recuse os arquivos.
    const fits = (last.body.content?.length ?? 0) + 1 + missingFilesNote(items).length <= MAX_CONTENT;
    if (index === 0 && fits) last.attachments = items;
    else payloads.push({ body: {}, attachments: items });
  });

  const extension = message.author?.avatar ? `avatars/${message.author.id}/${message.author.avatar}` : `embed/avatars/${defaultAvatar(message.author)}`;
  for (const { body } of payloads) {
    body.username = anonymous ? FALLBACK_USERNAME : name.slice(0, 80);
    body.avatar_url = `https://cdn.discordapp.com/${extension}.png`;
    body.allowed_mentions = { parse: [] };
    if (message.flags & 4) body.flags = 4; // SUPPRESS_EMBEDS: o autor ocultou as prévias de links
  }
  return payloads;
}

const defaultAvatar = (author) => (BigInt(author?.id ?? 0) >> 22n) % 6n;

function replyQuote(message, remap) {
  if (message.type !== 19) return '';
  const original = message.referenced_message;
  if (!original) return '> Em resposta a uma mensagem apagada';
  // Sem crases: um bloco de código cortado engoliria o resto da mensagem.
  const line = remap(original.content, original).replace(/`/g, '').replace(/\s+/g, ' ').trim();
  const short = [...line].slice(0, 100).join('');
  return `> Em resposta a **${authorName(original.author)}**${short && `: ${short}${short === line ? '' : '…'}`}`;
}

function componentTexts(components) {
  return (components ?? []).flatMap((item) => [
    ...(item.type === 10 ? [item.content] : []),
    ...componentTexts(item.components),
    ...componentTexts([item.component, item.accessory].filter(Boolean)),
  ]);
}

function pollText(poll) {
  if (!poll) return '';
  const votes = (id) => {
    if (!poll.results) return 'votos desconhecidos';
    return `${poll.results.answer_counts.find((answer) => answer.id === id)?.count ?? 0} voto(s)`;
  };
  return [
    `**Enquete: ${poll.question?.text ?? ''}**`,
    ...(poll.answers ?? []).map((answer) => `- ${answer.poll_media?.text ?? answer.poll_media?.emoji?.name ?? ''}: ${votes(answer.answer_id)}`),
  ].join('\n');
}

function reactionsText(reactions, state) {
  if (!reactions?.length) return '';
  return `-# Reações: ${reactions.map(({ emoji, count }) => {
    const text = emoji.id ? remapContent(`<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`, state, {}) : emoji.name;
    return `${text} ${count}`;
  }).join(' · ')}`;
}

function cleanEmbed(embed, remap) {
  const { title, url, timestamp, color, footer, author } = embed;
  return {
    title, url, timestamp, color,
    description: embed.description && remap(embed.description).slice(0, 4096),
    footer: footer && { text: footer.text, icon_url: footer.icon_url },
    author: author && { name: author.name, url: author.url, icon_url: author.icon_url },
    image: embed.image && { url: embed.image.url },
    thumbnail: embed.thumbnail && { url: embed.thumbnail.url },
    fields: embed.fields?.map((field) => ({ name: field.name, value: remap(field.value).slice(0, 1024), inline: field.inline })),
  };
}

const embedLength = (embed) =>
  [embed.title, embed.description, embed.footer?.text, embed.author?.name, ...(embed.fields ?? []).flatMap((field) => [field.name, field.value])]
    .reduce((total, text) => total + (text?.length ?? 0), 0);

/** Agrupa até 10 itens sem passar de `max`; um item maior que `max` fica sozinho. */
function group(items, sizeOf, max) {
  const groups = [];
  let total = 0;
  for (const item of items) {
    const size = sizeOf(item) ?? 0;
    if (!groups.length || groups.at(-1).length === 10 || total + size > max) {
      groups.push([]);
      total = 0;
    }
    groups.at(-1).push(item);
    total += size;
  }
  return groups;
}

function splitContent(text) {
  const parts = [];
  const limit = MAX_CONTENT - 4; // espaço para fechar o bloco com "\n```"
  let rest = text;
  while (rest.length > MAX_CONTENT) {
    let cut = Math.max(rest.lastIndexOf('\n', limit), rest.lastIndexOf(' ', limit));
    let skip = 1;
    if (cut < limit / 2) {
      skip = 0;
      cut = limit;
      // Não corta no meio de um emoji nem de uma cerca de código.
      if (/[\uDC00-\uDFFF]/.test(rest[cut])) cut--;
      while (rest[cut] === '`' && rest[cut - 1] === '`' && cut > limit / 2) cut--;
    }
    const part = rest.slice(0, cut);
    rest = rest.slice(cut + skip);
    const fences = [...part.matchAll(/```([\w+-]{0,20}(?=\n))?/g)];
    if (fences.length % 2) {
      parts.push(`${part}\n\`\`\``);
      rest = `\`\`\`${fences.at(-1)[1] ?? ''}\n${rest}`;
    } else {
      parts.push(part);
    }
  }
  return [...parts, rest].filter((part) => part.trim());
}
