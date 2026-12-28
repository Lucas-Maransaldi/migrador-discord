import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { Routes } from 'discord.js';
import { createRest, loadConfig } from './config.js';
import { FALLBACK_USERNAME, missingFilesNote, toWebhookPayloads } from './remap.js';
import { appendJsonl, readJson, readJsonl, repairJsonl, safeName, writeJson } from './store.js';

const WEBHOOK_NAME = 'Migração';
const CHANNEL_TYPES = new Set([0, 2, 5, 13, 15, 16]);
const FORUM_TYPES = new Set([15, 16]);
const MESSAGE_TYPES = new Set([0, 19, 20, 23]);
const PARALLEL = 4;
const SENDS_PER_MINUTE = 30;
// Nenhum nível de boost aceita mais; tentar só gastaria memória e tempo.
const MAX_FILE_BYTES = 100 * 1024 * 1024;

const byId = (a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

/** channelIds: IDs antigos; ausente = todos. */
export async function reinsertMessages({ rest, dataDir, newGuildId, channelIds, apply = false, retryDelay = 5000, log = console.log }) {
  const statePath = join(dataDir, 'state.json');
  const state = readJson(statePath, null);
  if (!state) throw new Error('state.json não existe. Rode antes: npm run restore -- --apply');
  if (state.newGuildId !== newGuildId) throw new Error('state.json é de outro servidor novo. Confira NEW_GUILD_ID.');
  const saveState = () => writeJson(statePath, state);

  const exported = readJson(join(dataDir, 'export', 'guild.json'));
  const names = {
    roles: new Map(exported.roles.map((role) => [role.id, role.name])),
    channels: new Map([...exported.channels, ...exported.threads].map((channel) => [channel.id, channel.name])),
  };

  const problems = [];
  const report = async (where, text) => {
    problems.push(`${where}: ${text}`);
    log(`AVISO ${where}: ${text}`);
    if (apply) await appendJsonl(join(dataDir, 'messages-report.jsonl'), { at: new Date().toISOString(), where, text });
  };

  let channels = exported.channels.filter((channel) => CHANNEL_TYPES.has(channel.type));
  if (channelIds) {
    channels = channelIds.map((id) => {
      const channel = channels.find((item) => item.id === id);
      if (!channel) throw new Error(`O canal ${id} não está na exportação ou não é um canal de mensagens.`);
      if (!state.channels[id]) throw new Error(`O canal #${channel.name} (${id}) não está em state.json. Rode o restore antes.`);
      return channel;
    });
  }
  const destinations = new Map((await rest.get(Routes.guildChannels(newGuildId))).map((channel) => [channel.id, channel]));
  const selected = [];
  for (const channel of channels) {
    const newId = state.channels[channel.id];
    if (!newId) {
      await report(`#${channel.name}`, 'canal sem correspondente no servidor novo; pulado');
      continue;
    }
    if (destinations.get(newId)?.guild_id !== newGuildId) {
      throw new Error(`O destino de #${channel.name} (${newId}) não existe no servidor novo. Rode o restore de novo.`);
    }
    selected.push(channel);
  }

  const threadsOf = (channel) => exported.threads.filter((thread) => thread.parent_id === channel.id).sort(byId);
  const logPath = (sourceId) => join(dataDir, 'state-messages', `${sourceId}.jsonl`);

  async function progressOf(sourceId) {
    let oldId = 0n;
    let newId = '0';
    for await (const record of readJsonl(logPath(sourceId))) {
      oldId = BigInt(record.oldId);
      newId = record.newIds.at(-1) ?? newId;
    }
    return { oldId, newId };
  }

  async function* pendingMessages(sourceId, lastOldId) {
    for await (const message of readJsonl(join(dataDir, 'export', 'messages', `${sourceId}.jsonl`))) {
      if (BigInt(message.id) > lastOldId && MESSAGE_TYPES.has(message.type)) yield message;
    }
  }

  if (!apply) return simulate();

  const queue = [...selected];
  let sentTotal = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let channel = queue.shift(); channel; channel = queue.shift()) {
      try {
        const sent = await migrateChannel(channel);
        sentTotal += sent;
        log(`#${channel.name}: ${sent} mensagens reinseridas agora`);
      } catch (error) {
        await report(`#${channel.name}`, `interrompido: ${error.message}`);
      }
    }
  }));
  return { sent: sentTotal, problems };

  async function simulate() {
    const rows = [];
    for (const channel of selected) {
      const row = { id: channel.id, name: channel.name, messages: 0, attachments: 0, minutes: 0 };
      let sends = 0;
      for (const source of [channel, ...threadsOf(channel)]) {
        const { oldId } = await progressOf(source.id);
        for await (const message of pendingMessages(source.id, oldId)) {
          const payloads = toWebhookPayloads(message, { state, names });
          row.messages++;
          sends += payloads.length;
          row.attachments += payloads.reduce((total, payload) => total + payload.attachments.length, 0);
        }
      }
      row.minutes = Math.ceil(sends / SENDS_PER_MINUTE);
      rows.push(row);
      log(`#${row.name}: ${row.messages} mensagens, ${row.attachments} anexos, cerca de ${row.minutes} min`);
    }
    const minutes = Math.ceil(Math.max(0, ...rows.map((row) => row.minutes), rows.reduce((total, row) => total + row.minutes, 0) / PARALLEL));
    log(`Simulação: nada foi enviado. Tempo total estimado: ${minutes} min. Use --apply para executar.`);
    return { rows, minutes, problems };
  }

  async function migrateChannel(channel) {
    const parentId = state.channels[channel.id];
    const isForum = FORUM_TYPES.has(channel.type);
    const { hook, hookIds } = await prepareWebhook(channel.id, parentId);
    let sent = 0;
    if (!isForum) sent += await sendAll(channel, { id: parentId, hook, hookIds });

    const threads = threadsOf(channel);
    if (!threads.length) return sent;

    const threadIds = new Set(threads.map((thread) => thread.id));
    const starters = new Map();
    for await (const record of readJsonl(logPath(channel.id))) {
      if (threadIds.has(record.oldId)) starters.set(record.oldId, record.newIds[0]);
    }
    // Threads criadas em uma execução que caiu antes de gravar o mapa.
    let orphans = threads.every((thread) => state.threads[thread.id]) ? [] : await listOrphans(parentId);

    for (const thread of threads) {
      try {
        const target = { hook, hookIds, threadId: state.threads[thread.id] };
        let current;
        if (target.threadId) {
          current = await rest.get(Routes.channel(target.threadId));
          if (current.guild_id !== newGuildId) throw new Error('a thread de destino não pertence ao servidor novo');
        } else if (isForum) {
          target.findPost = async (header, refresh) => {
            if (refresh) orphans = await listOrphans(parentId);
            return findPost(orphans, thread, header);
          };
          target.post = {
            thread_name: thread.name.slice(0, 100),
            applied_tags: (thread.applied_tags ?? []).map((tag) => state.tags[tag]).filter(Boolean).slice(0, 5),
          };
        } else {
          current = await openThread(thread, parentId, starters.get(thread.id), orphans);
          target.threadId = current.id;
          saveThread(thread.id, current.id);
        }
        target.id = target.threadId;
        target.onPost = (id) => saveThread(thread.id, id);
        const sentHere = await sendAll(thread, target);
        sent += sentHere;
        if (target.id) await restoreThreadStatus(thread, target.id, sentHere ? null : current);
        else await report(`${channel.name} > ${thread.name}`, 'post sem mensagens reinseríveis; não foi criado');
      } catch (error) {
        await report(`${channel.name} > ${thread.name}`, `interrompida: ${error.message}`);
      }
    }
    return sent;
  }

  function saveThread(oldId, newId) {
    state.threads[oldId] = newId;
    saveState();
  }

  async function prepareWebhook(oldId, newId) {
    const saved = state.webhooks[oldId];
    const existing = (await rest.get(Routes.channelWebhooks(newId))).filter((item) => item.token);
    const { id, token } = existing.find((item) => item.id === saved?.id)
      ?? existing.find((item) => item.name === WEBHOOK_NAME)
      ?? await rest.post(Routes.channelWebhooks(newId), { body: { name: WEBHOOK_NAME } });
    if (id !== saved?.id) {
      state.webhooks[oldId] = { id, token };
      saveState();
    }
    // O último envio antes de uma queda pode ter sido feito pelo webhook anterior.
    return { hook: { id, token }, hookIds: [id, saved?.id] };
  }

  async function listOrphans(parentId) {
    const active = await rest.get(Routes.guildActiveThreads(newGuildId));
    const archived = await rest.get(Routes.channelThreads(parentId, 'public'), { query: new URLSearchParams({ limit: '100' }) });
    const known = new Set(Object.values(state.threads));
    return [...active.threads, ...archived.threads].filter((thread) => thread.parent_id === parentId && !known.has(thread.id));
  }

  async function findPost(orphans, thread, header) {
    for (const orphan of orphans.filter((item) => item.name === thread.name.trim())) {
      try {
        const starter = await rest.get(Routes.channelMessage(orphan.id, orphan.id));
        if (starter.webhook_id && starter.content.startsWith(header)) return orphan.id;
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
  }

  async function openThread(thread, parentId, starterId, orphans) {
    const isPrivate = thread.type === 12;
    const body = { name: thread.name.slice(0, 100), auto_archive_duration: thread.thread_metadata?.auto_archive_duration };
    if (starterId) {
      return orphans.find((orphan) => orphan.id === starterId) ?? rest.post(Routes.threads(parentId, starterId), { body });
    }
    // Só reaproveita se estiver vazia: pode haver outra com o mesmo nome criada por alguém.
    const orphan = orphans.find((item) => item.name === thread.name.trim() && !item.message_count && (item.type === 12) === isPrivate);
    if (orphan) return orphan;
    const publicType = destinations.get(parentId).type === 5 ? 10 : 11;
    return rest.post(Routes.threads(parentId), {
      body: { ...body, type: isPrivate ? 12 : publicType, ...(isPrivate && { invitable: thread.thread_metadata?.invitable }) },
    });
  }

  /** current: estado lido antes de enviar, ou null se houve envio (que desarquiva a thread). */
  async function restoreThreadStatus(thread, newId, current) {
    const { archived = false, locked = false } = thread.thread_metadata ?? {};
    if (!archived && !locked) return;
    const now = current?.thread_metadata;
    if (now?.archived === archived && now?.locked === locked) return;
    // A API só edita threads desarquivadas.
    if (now?.archived) await rest.patch(Routes.channel(newId), { body: { archived: false } });
    await rest.patch(Routes.channel(newId), { body: { archived, locked } });
  }

  /** target.id é o canal ou a thread de destino; vazio enquanto o post do fórum não existe. */
  async function sendAll(source, target) {
    repairJsonl(logPath(source.id));
    let { oldId, newId: lastNewId } = await progressOf(source.id);
    let count = 0;
    for await (const message of pendingMessages(source.id, oldId)) {
      const anonymousPayloads = () => toWebhookPayloads(message, { state, names, anonymous: true });
      let payloads = toWebhookPayloads(message, { state, names });
      let newIds = [];

      if (count === 0) {
        // Uma queda entre o envio e a gravação deixa partes desta mensagem no destino.
        if (!target.id) await adoptPost(target, headerOf(payloads[0]), false);
        const landed = target.id ? await listLanded(target, lastNewId) : [];
        if (landed[0]?.author?.username === FALLBACK_USERNAME) payloads = anonymousPayloads();
        if (landed.length > payloads.length || (landed.length && !landed[0].content.startsWith(headerOf(payloads[0])))) {
          throw new Error('o destino tem mensagens reinseridas que não constam em state-messages; nada foi enviado para não duplicar');
        }
        newIds = landed.map((item) => item.id);
      }

      while (newIds.length < payloads.length) {
        const after = newIds.at(-1) ?? lastNewId;
        let result;
        try {
          result = await deliver(source, target, payloads[newIds.length], after);
        } catch (error) {
          if (!error.usernameRefused || newIds.length) throw error;
          payloads = anonymousPayloads();
          result = await deliver(source, target, payloads[0], after);
        }
        if (!target.id) setPost(target, result.channel_id);
        newIds.push(result.id);
      }
      await appendJsonl(logPath(source.id), { oldId: message.id, newIds });
      lastNewId = newIds.at(-1);
      count++;
      if (count % 100 === 0) log(`${source.name}: ${count} mensagens...`);
    }
    return count;
  }

  function setPost(target, id) {
    target.id = target.threadId = id;
    target.onPost(id);
  }

  async function adoptPost(target, header, refresh) {
    const id = await target.findPost(header, refresh);
    if (id) setPost(target, id);
  }

  async function listLanded({ id, hookIds }, after) {
    const found = await rest.get(Routes.channelMessages(id), { query: new URLSearchParams({ after, limit: '100' }) });
    return found.filter((item) => item.type === 0 && item.webhook_id && hookIds.includes(item.webhook_id)).sort(byId);
  }

  /** Envia uma parte. O que a API recusar vira aviso no texto, para a contagem de partes não mudar. */
  async function deliver(source, target, payload, after) {
    let body = { ...payload.body, ...(target.id ? {} : target.post) };
    const withNote = (note) => {
      const content = [body.content, note].filter(Boolean).join('\n');
      return content.length <= 2000 ? content : body.content;
    };

    let files = [];
    const missing = [];
    for (const attachment of payload.attachments) {
      const path = join(dataDir, 'export', 'attachments', source.id, `${attachment.id}-${safeName(attachment.filename)}`);
      if (attachment.size > MAX_FILE_BYTES || !existsSync(path)) missing.push(attachment);
      else files.push({ name: attachment.filename, data: await readFile(path) });
    }
    if (missing.length) {
      body.content = withNote(missingFilesNote(missing));
      await report(source.name, `anexos ausentes ou grandes demais: ${missing.map((file) => file.filename).join(', ')}`);
    }

    let isPlaceholder = false;
    for (let failures = 0; ;) {
      try {
        return await execute(target, body, files);
      } catch (error) {
        if (!error.status || error.status >= 500) {
          // Sem resposta confiável: a mensagem pode ter sido publicada.
          if (++failures > 3) throw error;
          await sleep(retryDelay * failures);
          if (!target.id) {
            await adoptPost(target, headerOf({ body }), true);
            if (target.id) return { id: target.id, channel_id: target.id };
          } else {
            const [landed] = await listLanded(target, after);
            if (landed) return landed;
          }
          continue;
        }
        const refused = error.status === 400 || error.status === 413 || error.code === 40005;
        if (!refused || error.usernameRefused || isPlaceholder) throw error;
        if (files.length) {
          body.content = withNote(missingFilesNote(payload.attachments));
          files = [];
          await report(source.name, `anexos recusados (${error.message}): ${payload.attachments.map((file) => file.filename).join(', ')}`);
        } else if (body.embeds) {
          const { embeds, ...withoutEmbeds } = body;
          body = { ...withoutEmbeds, content: withNote('[embed não reinserido]') };
          await report(source.name, `embed recusado (${error.message})`);
        } else {
          body.content = `${headerOf({ body })}\n[conteúdo recusado pelo Discord]`;
          isPlaceholder = true;
          await report(source.name, `conteúdo recusado (${error.message}): ${body.content.split('\n')[0]}`);
        }
      }
    }
  }

  async function execute({ hook, threadId }, body, files) {
    const query = new URLSearchParams({ wait: 'true', ...(threadId && { thread_id: threadId }) });
    try {
      return await rest.post(Routes.webhook(hook.id, hook.token), { auth: false, query, body, files });
    } catch (error) {
      // O erro original traz a URL, que contém o token do webhook.
      throw Object.assign(new Error(error.message.replaceAll(hook.token, '***')), {
        status: error.status, code: error.code, usernameRefused: Boolean(error.rawError?.errors?.username),
      });
    }
  }
}

const headerOf = ({ body }) => (body.content ?? '').split('\n')[0];

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { channels: { type: 'string' }, all: { type: 'boolean' }, apply: { type: 'boolean' } } });
    const channelIds = values.channels && [...new Set(values.channels.split(',').map((id) => id.trim()).filter(Boolean))];
    if (Boolean(channelIds?.length) === Boolean(values.all)) throw new Error('Informe --channels id,id ou --all.');
    const { token, newGuildId, dataDir } = loadConfig();
    const rest = createRest(token);
    // As repetições automáticas do REST duplicariam mensagens já publicadas; deliver confere o destino antes de repetir.
    rest.options.retries = 0;
    rest.options.timeout = 5 * 60_000; // envio de anexos em conexões lentas
    const { problems } = await reinsertMessages({ rest, dataDir, newGuildId, channelIds: values.all ? undefined : channelIds, apply: values.apply });
    if (problems.length) {
      console.log(`${problems.length} aviso(s). ${values.apply ? `Detalhes em ${join(dataDir, 'messages-report.jsonl')}` : ''}`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
