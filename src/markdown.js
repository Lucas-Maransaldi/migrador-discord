const CHANNEL_TYPES = {
  0: 'texto', 2: 'voz', 4: 'categoria', 5: 'anúncios', 10: 'thread de anúncios', 11: 'thread pública',
  12: 'thread privada', 13: 'palco', 15: 'fórum', 16: 'mídia',
};

const USER_TYPES = new Set([0, 19, 20, 23]);
const SYSTEM_TEXT = {
  4: 'mudou o nome do canal', 6: 'fixou uma mensagem', 7: 'entrou no servidor', 8: 'impulsionou o servidor',
  9: 'impulsionou o servidor, que chegou ao nível 1', 10: 'impulsionou o servidor, que chegou ao nível 2',
  11: 'impulsionou o servidor, que chegou ao nível 3', 12: 'passou a seguir um canal de anúncios aqui',
  18: 'criou uma thread', 21: 'iniciou a thread a partir de uma mensagem', 24: 'teve uma mensagem tratada pelo AutoMod',
  27: 'iniciou um palco', 28: 'encerrou um palco', 31: 'mudou o tópico do palco', 46: 'teve uma enquete encerrada',
};

const escapeMd = (text) => String(text).replace(/[\\`*_[\]<>]/g, '\\$&');
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
const quote = (text) => text.replace(/^/gm, '> ');
const userName = (user) => user?.global_name ?? user?.username;

function utc(value) {
  const date = new Date(value ?? NaN);
  return isNaN(date) ? 'data desconhecida' : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function authorName({ author }, { users }) {
  return users?.get(author?.id) ?? userName(author) ?? (author?.id ? `usuário ${author.id}` : 'autor desconhecido');
}

function resolve(text, message, { users, roles, channels }) {
  const named = (list, id) => list?.find((item) => item.id === id);
  return (text ?? '')
    .replace(/<@!?(\d+)>/g, (_, id) =>
      `@${users?.get(id) ?? userName(named([...(message.mentions ?? []), message.author ?? {}], id)) ?? `usuário ${id}`}`)
    .replace(/<@&(\d+)>/g, (_, id) => `@${roles?.get(id) ?? `cargo ${id}`}`)
    .replace(/<#(\d+)>/g, (_, id) => `#${channels?.get(id) ?? named(message.mention_channels, id)?.name ?? `canal ${id}`}`)
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/<t:(-?\d+)(?::\w)?>/g, (_, seconds) => utc(seconds * 1000));
}

const emojiText = (emoji) => (emoji?.id ? `:${emoji.name ?? emoji.id}:` : emoji?.name ?? '');

function componentTexts(component) {
  if (!component) return [];
  const { content, label, description, url, components, accessory, component: child, items } = component;
  return [content, label, description, url, ...[...(components ?? []), accessory, child, ...(items ?? [])].flatMap(componentTexts)];
}

function renderEmbed({ title, url, description, fields }) {
  return [title && `**${title}**`, url, description, ...(fields ?? []).map(({ name, value }) => `**${name ?? ''}:** ${value ?? ''}`)]
    .filter(Boolean).join('\n\n');
}

function renderPoll({ question, answers, results }) {
  const options = (answers ?? []).map(({ answer_id, poll_media }) => {
    const text = [emojiText(poll_media?.emoji), poll_media?.text].filter(Boolean).join(' ');
    // A API omite de answer_counts as opções sem voto; sem a lista, o total é desconhecido.
    const counts = results?.answer_counts;
    const count = counts?.find((item) => item.id === answer_id)?.count ?? 0;
    return `- ${text}: ${counts ? `${count} ${count === 1 ? 'voto' : 'votos'}` : 'votos desconhecidos'}`;
  });
  return `**Enquete:** ${question?.text ?? ''}\n\n${options.join('\n')}`;
}

function renderAttachment(attachment, { attachmentPath }) {
  const name = escapeMd(oneLine(attachment.filename ?? `anexo ${attachment.id}`));
  const path = attachmentPath?.(attachment);
  if (!path) return `${name} (arquivo não salvo)`;
  // encodeURIComponent lança erro com surrogate solto e não codifica parênteses, que fechariam o link.
  const link = path.toWellFormed().split(/[\\/]/).map(encodeURIComponent).join('/').replaceAll('(', '%28').replaceAll(')', '%29');
  return `[${name}](${link})`;
}

function renderBody(message, ctx) {
  const text = (value) => resolve(value, message, ctx);
  return [
    text(message.content),
    ...(message.message_snapshots ?? []).map(({ message: original }) =>
      quote(['**Encaminhada**', ...renderBody(original ?? {}, ctx)].join('\n\n'))),
    ...(message.embeds ?? []).map((embed) => text(renderEmbed(embed))).filter(Boolean).map(quote),
    ...(message.components ?? []).flatMap(componentTexts).filter(Boolean).map(text),
    message.poll && renderPoll(message.poll),
    ...(message.sticker_items ?? []).map(({ name }) => `Figurinha: ${name}`),
    ...(message.attachments ?? []).map((attachment) => renderAttachment(attachment, ctx)),
  ].filter(Boolean);
}

function renderReply({ type, referenced_message: original }, ctx) {
  if (original) {
    const text = oneLine(resolve(original.content, original, ctx)) || '(sem texto)';
    return `> Em resposta a **${escapeMd(authorName(original, ctx))}**: ${text}`;
  }
  // null é mensagem apagada; campo ausente é a API que não a carregou.
  if (original === null) return '> Em resposta a: mensagem original apagada';
  if (type === 19) return '> Em resposta a: mensagem original indisponível';
}

export function renderHeader(channel, { category, parent } = {}) {
  const lines = [
    ['ID', channel.id],
    ['Categoria', category?.name ?? category],
    ['Canal', parent?.name ?? parent],
    ['Tipo', CHANNEL_TYPES[channel.type] ?? `desconhecido (${channel.type})`],
    ['Tópico', oneLine(channel.topic ?? '')],
  ].filter(([, value]) => value).map(([label, value]) => `- **${label}:** ${value}`);
  return `# ${channel.name ?? channel.id}\n\n${lines.join('\n')}\n\n---\n\n`;
}

export function renderMessage(message, ctx = {}) {
  const type = message.type ?? 0;
  const isSystem = !USER_TYPES.has(type);
  const author = escapeMd(authorName(message, ctx));
  const time = utc(message.timestamp);
  const body = renderBody(message, ctx);
  if (!isSystem && !body.length) body.push('*Mensagem sem conteúdo legível.*');
  const reactions = (message.reactions ?? []).map(({ emoji, count }) => `${emojiText(emoji)} ${count ?? '?'}`);
  return [
    isSystem ? `*${author} · ${time} · ${SYSTEM_TEXT[type] ?? `mensagem de sistema (tipo ${type})`}*` : `**${author}** · ${time}`,
    renderReply(message, ctx),
    ...body,
    reactions.length && `Reações: ${reactions.join(' · ')}`,
  ].filter(Boolean).join('\n\n') + '\n\n';
}
