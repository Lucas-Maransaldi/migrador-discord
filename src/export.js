import { createWriteStream, existsSync, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { Routes } from 'discord.js';
import { check, describeProblems } from './check.js';
import { createRest, loadConfig, readOnly } from './config.js';
import { renderHeader, renderMessage } from './markdown.js';
import { appendJsonl, readJson, readJsonl, repairJsonl, safeName, writeJson } from './store.js';

const PARALLEL_CHANNELS = 4;
const CDN = 'https://cdn.discordapp.com';
const WITH_MESSAGES = [0, 2, 5, 13];
const WITH_THREADS = [0, 5, 15, 16];
const STICKER_EXT = { 1: 'png', 2: 'png', 3: 'json', 4: 'gif' };

export async function downloadFile(url, path) {
  const response = await fetch(url);
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  }
  await mkdir(dirname(path), { recursive: true });
  await pipeline(response.body ?? [], createWriteStream(`${path}.tmp`));
  await rename(`${path}.tmp`, path);
}

const attachmentsOf = (message) =>
  [message, ...(message.message_snapshots ?? []).map((snapshot) => snapshot.message)].flatMap((item) => item?.attachments ?? []);

const isEmpty = (message) => !message.content && !message.poll && !attachmentsOf(message).length
  && !['embeds', 'components', 'sticker_items', 'message_snapshots'].some((key) => message[key]?.length);

const keepMissing = (current, previous = []) => {
  const found = new Set(current.map(({ id }) => id));
  return [...current, ...previous.filter(({ id }) => !found.has(id))];
};

/** `rest` só precisa de `get`. `hiddenChannels` e `checkWarnings` são o que a checagem encontrou. */
export async function exportGuild({
  rest, dataDir, oldGuildId, members = false, exclude = [], hiddenChannels = [], checkWarnings = [],
  download = downloadFile, log = console.log,
}) {
  const root = join(dataDir, 'export');
  const guildPath = join(root, 'guild.json');
  const messagesPath = (id) => join(root, 'messages', `${id}.jsonl`);
  const attachmentFile = (channelId, { id, filename }) => join(root, 'attachments', channelId, `${id}-${safeName(filename)}`);

  const warnings = [...checkWarnings];
  let complete = !hiddenChannels.length && !checkWarnings.length;
  const fail = (what, error) => {
    complete = false;
    warnings.push(`${what}: ${error.message}`);
  };

  const previous = readJson(guildPath, null);
  if (previous && previous.guild.id !== oldGuildId) throw new Error(`${root} já tem a exportação de outro servidor (${previous.guild.id})`);

  const [guild, roles, channels, emojis, stickers] = await Promise.all(
    [Routes.guild, Routes.guildRoles, Routes.guildChannels, Routes.guildEmojis, Routes.guildStickers].map((route) => rest.get(route(oldGuildId))),
  );
  const unknown = exclude.filter((id) => !channels.some((channel) => channel.id === id));
  if (unknown.length) throw new Error(`--exclude: canal não encontrado: ${unknown.join(', ')}`);
  const isExcluded = ({ id, parent_id }) => exclude.includes(id) || exclude.includes(parent_id);
  const excludedIds = new Set(channels.filter(isExcluded).map(({ id }) => id));
  for (const { id, name } of channels) if (excludedIds.has(id)) warnings.push(`Canal ${name} (${id}): mensagens não exportadas por --exclude`);

  // Se o processo cair, um relatório antigo não pode continuar dizendo que está completo.
  writeJson(join(root, 'report.json'), { complete: false, hiddenChannels, warnings: ['A exportação não terminou. Execute de novo.'] });

  // O que sumiu do servidor continua em guild.json; sem isso, as mensagens já salvas perderiam nome e lugar.
  const data = {
    exportedAt: new Date().toISOString(), guild, roles, channels: keepMissing(channels, previous?.channels),
    threads: previous?.threads ?? [], emojis, stickers,
    extras: previous?.extras ?? { onboarding: null, welcomeScreen: null, autoModeration: null, events: null, soundboard: null },
  };
  writeJson(guildPath, data);

  for (const [key, route] of Object.entries({
    onboarding: Routes.guildOnboarding, welcomeScreen: Routes.guildWelcomeScreen, autoModeration: Routes.guildAutoModerationRules,
    events: Routes.guildScheduledEvents, soundboard: Routes.guildSoundboardSounds,
  })) {
    try {
      data.extras[key] = await rest.get(route(oldGuildId));
    } catch (error) {
      // Servidor sem o recurso também responde com erro, então isto não torna a cópia incompleta.
      warnings.push(`Não foi possível ler ${key}: ${error.message}`);
    }
  }

  const threads = new Map();
  const addThreads = (list) => list.filter((thread) => !threads.has(thread.id) && threads.set(thread.id, thread)).length;
  try {
    addThreads((await rest.get(Routes.guildActiveThreads(oldGuildId))).threads);
  } catch (error) {
    fail('Threads ativas', error);
  }
  for (const channel of channels) {
    if (excludedIds.has(channel.id) || !WITH_THREADS.includes(channel.type)) continue;
    // Anúncios entram nas privadas porque o canal pode ter sido de texto antes.
    for (const kind of [0, 5].includes(channel.type) ? ['public', 'private'] : ['public']) {
      try {
        let before;
        for (;;) {
          const query = new URLSearchParams({ limit: 100, ...(before && { before }) });
          const page = await rest.get(Routes.channelThreads(channel.id, kind), { query });
          const added = addThreads(page.threads);
          if (!page.has_more) break;
          if (!page.threads.length) throw new Error('a API indicou mais threads, mas não as enviou');
          const last = page.threads.at(-1).thread_metadata.archive_timestamp;
          // +1 ms repete o último instante: outra thread arquivada junto pode ter ficado fora da página.
          before = added ? new Date(Date.parse(last) + 1).toISOString() : last;
        }
      } catch (error) {
        fail(`Threads arquivadas (${kind}) de ${channel.name} (${channel.id})`, error);
      }
    }
  }
  const currentThreads = [...threads.values()].filter((thread) => !excludedIds.has(thread.parent_id));
  data.threads = keepMissing([...threads.values()], previous?.threads);
  writeJson(guildPath, data);

  const current = new Set([...channels, ...threads.values()].map(({ id }) => id));
  for (const { id, name, parent_id } of [...data.channels, ...data.threads]) {
    if (!current.has(id) && !excludedIds.has(parent_id)) warnings.push(`${name} (${id}): não encontrado agora; mantido da exportação anterior`);
  }

  const saveAsset = async (url, path) => {
    try {
      await download(url, join(root, 'assets', path));
    } catch (error) {
      fail(`Arquivo ${path}`, error);
    }
  };
  if (guild.icon) {
    const ext = guild.icon.startsWith('a_') ? 'gif' : 'png';
    await saveAsset(`${CDN}/icons/${guild.id}/${guild.icon}.${ext}?size=4096`, `icon.${ext}`);
  }
  for (const { id, animated } of emojis) {
    const path = `emojis/${id}.${animated ? 'webp' : 'png'}`;
    // A documentação avisa que emoji animado enviado em WebP não converte bem para GIF.
    if (!existsSync(join(root, 'assets', path))) await saveAsset(`${CDN}/${path}${animated ? '?animated=true' : ''}`, path);
  }
  for (const { id, format_type } of stickers) {
    const path = `stickers/${id}.${STICKER_EXT[format_type] ?? 'png'}`;
    const host = format_type === 4 ? 'https://media.discordapp.net' : CDN;
    if (!existsSync(join(root, 'assets', path))) await saveAsset(`${host}/${path}`, path);
  }

  if (members) {
    try {
      const path = join(root, 'members.json');
      const found = [];
      for (let after = '0'; ;) {
        const page = await rest.get(Routes.guildMembers(oldGuildId), { query: new URLSearchParams({ limit: 1000, after }) });
        if (!page.length) break;
        found.push(...page.map(({ user, nick, roles }) => ({ id: user.id, name: nick ?? user.global_name ?? user.username, roleIds: roles })));
        after = page.map(({ user }) => user.id).reduce((a, b) => (BigInt(a) > BigInt(b) ? a : b));
      }
      writeJson(path, keepMissing(found, readJson(path, [])));
    } catch (error) {
      fail('Membros', error);
    }
  }

  const saveAttachments = async (channelId, message) => {
    for (const attachment of attachmentsOf(message)) {
      const path = attachmentFile(channelId, attachment);
      const isSaved = () => statSync(path, { throwIfNoEntry: false })?.size === attachment.size;
      if (isSaved()) continue;
      try {
        try {
          await download(attachment.url, path);
        } catch (error) {
          if (![403, 404].includes(error.status)) throw error;
          // O link é assinado e expira; a mensagem relida traz um novo.
          const fresh = attachmentsOf(await rest.get(Routes.channelMessage(channelId, message.id))).find(({ id }) => id === attachment.id);
          if (!fresh) throw error;
          await download(fresh.url, path);
        }
        if (!isSaved()) throw new Error('o tamanho baixado não confere');
      } catch (error) {
        fail(`Anexo ${attachment.filename} da mensagem ${message.id} no canal ${channelId}`, error);
      }
    }
  };

  const users = new Map();
  const addUsers = ({ author, mentions, webhook_id }) => {
    // O mesmo webhook publica com nomes diferentes, então o nome fica só na mensagem.
    for (const user of [!webhook_id && author, ...(mentions ?? [])]) if (user) users.set(user.id, user.global_name ?? user.username);
  };

  const exportMessages = async (channel) => {
    const path = messagesPath(channel.id);
    const label = `${channel.name} (${channel.id})`;
    let last = '0';
    let total = 0;
    let common = 0;
    let empty = 0;
    const count = (message) => {
      last = message.id;
      total++;
      addUsers(message);
      if (![0, 19].includes(message.type)) return;
      common++;
      if (isEmpty(message)) empty++;
    };
    try {
      repairJsonl(path);
      for await (const message of readJsonl(path)) {
        count(message);
        // Anexo que falhou na execução anterior ganha nova tentativa.
        await saveAttachments(channel.id, message);
      }
      for (;;) {
        const query = new URLSearchParams({ limit: 100, after: last });
        const page = await rest.get(Routes.channelMessages(channel.id), { query });
        // Só uma página vazia encerra: uma página curta não garante que o histórico acabou.
        if (!page.length) break;
        page.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
        if (BigInt(page[0].id) <= BigInt(last)) throw new Error('a API repetiu mensagens já lidas');
        for (const message of page) await saveAttachments(channel.id, message);
        for (const message of page) {
          await appendJsonl(path, message);
          count(message);
        }
      }
      if (!total) warnings.push(`Canal ${label}: 0 mensagens; confira se está mesmo vazio`);
    } catch (error) {
      fail(`Canal ${label}`, error);
    }
    if (empty > common * 0.2) warnings.push(`Canal ${label}: ${empty} de ${common} mensagens sem conteúdo; a intent Message Content pode estar desligada`);
    log(`${total ? '' : '>>> '}${label}: ${total} mensagens`);
  };

  const queue = [...channels.filter(({ id, type }) => WITH_MESSAGES.includes(type) && !excludedIds.has(id)), ...currentThreads].values();
  await Promise.all(Array.from({ length: PARALLEL_CHANNELS }, async () => {
    for (const channel of queue) await exportMessages(channel);
  }));

  const mdRoot = join(root, 'channels');
  try {
    await rm(mdRoot, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    fail('Limpeza dos MDs antigos', error);
  }
  const byId = new Map(data.channels.map((channel) => [channel.id, channel]));
  const names = (list) => new Map(list.map(({ id, name }) => [id, name]));
  const context = { users, roles: names(roles), channels: names([...data.channels, ...data.threads]) };
  const fileName = ({ id, name }) => `${safeName(name)}--${id}`;
  const writeMarkdown = async (channel, parent) => {
    const category = byId.get((parent ?? channel).parent_id);
    const path = join(mdRoot, category ? safeName(category.name) : '_sem-categoria', parent ? fileName(parent) : '', `${fileName(channel)}.md`);
    const attachmentPath = (attachment) => {
      const file = attachmentFile(channel.id, attachment);
      return existsSync(file) ? relative(dirname(path), file) : undefined;
    };
    try {
      await mkdir(dirname(path), { recursive: true });
      await pipeline(async function* () {
        yield renderHeader(channel, { category, parent });
        for await (const message of readJsonl(messagesPath(channel.id))) {
          addUsers(message);
          yield renderMessage(message, { ...context, attachmentPath });
        }
      }, createWriteStream(path));
    } catch (error) {
      fail(`MD de ${channel.name} (${channel.id})`, error);
    }
  };
  for (const channel of data.channels) if (channel.type !== 4) await writeMarkdown(channel);
  for (const thread of data.threads) await writeMarkdown(thread, byId.get(thread.parent_id) ?? { id: thread.parent_id, name: 'canal-desconhecido' });

  const report = { complete, hiddenChannels, warnings };
  writeJson(join(root, 'report.json'), report);
  return report;
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: { members: { type: 'boolean' }, exclude: { type: 'string' }, 'allow-incomplete': { type: 'boolean' } },
    });
    const config = loadConfig();
    const rest = readOnly(createRest(config.token));
    const found = await check({ ...config, rest, members: values.members });
    const problems = describeProblems(found);
    if (problems.length && !values['allow-incomplete']) {
      throw new Error(`A cópia ficaria incompleta:\n${problems.join('\n')}\nCorrija as permissões ou use -- --allow-incomplete.`);
    }
    const { complete, warnings } = await exportGuild({
      rest, dataDir: config.dataDir, oldGuildId: config.oldGuildId, members: values.members,
      exclude: values.exclude?.split(',').map((id) => id.trim()).filter(Boolean),
      hiddenChannels: found.hiddenChannels, checkWarnings: found.warnings,
    });
    for (const warning of warnings) console.log(`Aviso: ${warning}`);
    console.log(complete ? 'Exportação completa.' : 'Exportação INCOMPLETA: veja os avisos acima e em report.json.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
