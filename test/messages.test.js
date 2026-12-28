import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { reinsertMessages } from '../src/messages.js';
import { apiError, fakeRest, guildExport, ids, messages, NEW, OLD } from './fixtures.js';

const GENERAL = '921', FORUM = '925', TOKEN = 'token-secreto';

function setup(t, { files = {}, threads = [], state = {}, onSend = () => {} } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'reinsercao-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const put = (path, text) => {
    mkdirSync(join(dataDir, path, '..'), { recursive: true });
    writeFileSync(join(dataDir, path), text);
  };
  put('export/guild.json', JSON.stringify({ ...guildExport, threads }));
  put('state.json', JSON.stringify({
    newGuildId: NEW, roles: {}, channels: { [ids.general]: GENERAL, [ids.forum]: FORUM }, threads: {},
    tags: { [ids.tag]: '940' }, emojis: {}, stickers: {}, webhooks: {}, ...state,
  }));
  for (const [id, list] of Object.entries(files)) put(`export/messages/${id}.jsonl`, list.map((item) => `${JSON.stringify(item)}\n`).join(''));

  // Servidor de destino em memória.
  const posted = [];
  const newThreads = new Map();
  const hooks = [];
  let next = 5000;
  const addThread = (id, parent_id, body) => {
    const thread = { id, parent_id, guild_id: NEW, message_count: 0, thread_metadata: { archived: false, locked: false }, ...body };
    newThreads.set(id, thread);
    return thread;
  };
  const rest = fakeRest((method, route, { query, body, files: uploads }) => {
    if (method === 'POST' && route.startsWith('/webhooks/')) {
      onSend({ body, uploads, posted, before: true });
      const id = String(next++);
      const channel_id = query.get('thread_id') ?? (body.thread_name ? addThread(id, FORUM, { name: body.thread_name }).id : GENERAL);
      const message = { id, channel_id, type: 0, webhook_id: '777', content: body.content ?? '', author: { username: body.username }, body, uploads };
      posted.push(message);
      onSend({ body, uploads, posted });
      return message;
    }
    if (route === `/guilds/${NEW}/channels`) return [{ id: GENERAL, type: 0, guild_id: NEW }, { id: FORUM, type: 15, guild_id: NEW }];
    if (route === `/guilds/${NEW}/threads/active`) return { threads: [...newThreads.values()] };
    if (route.endsWith('/threads/archived/public')) return { threads: [] };
    if (route.endsWith('/webhooks')) {
      if (method === 'POST') hooks.push({ id: '777', token: TOKEN, name: body.name });
      return method === 'POST' ? hooks.at(-1) : hooks;
    }
    const [, channelId, rest_] = route.match(/^\/channels\/(\d+)(.*)$/);
    if (method === 'POST' && rest_.endsWith('/threads')) return addThread(rest_.match(/messages\/(\d+)/)?.[1] ?? String(next++), channelId, body);
    if (method === 'PATCH') return Object.assign(newThreads.get(channelId).thread_metadata, body);
    if (rest_ === '/messages') return posted.filter((item) => item.channel_id === channelId && BigInt(item.id) > BigInt(query.get('after')));
    if (rest_.startsWith('/messages/')) return posted.find((item) => item.id === rest_.split('/')[2]);
    if (rest_ === '') return newThreads.get(channelId);
    throw apiError(404);
  });
  const logs = [];
  const run = (options = {}) => reinsertMessages({ rest, dataDir, newGuildId: NEW, apply: true, retryDelay: 0, channelIds: [ids.general], log: (line) => logs.push(line), ...options });
  const records = (id) => readFileSync(join(dataDir, 'state-messages', `${id}.jsonl`), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const state_ = () => JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'));
  return { dataDir, rest, posted, newThreads, run, put, logs, records, state: state_ };
}

const all = Object.values(messages);

test('simulação só lê', async (t) => {
  const env = setup(t, { files: { [ids.general]: all } });
  const { rows } = await env.run({ apply: false });
  assert.equal(rows[0].messages, all.length - 1);
  assert.equal(rows[0].attachments, 1);
  assert.ok(env.rest.calls.every((call) => call.method === 'GET'));
  assert.ok(!existsSync(join(env.dataDir, 'state-messages')));
});

test('envia em ordem, sem mencionar ninguém, e não repete na segunda execução', async (t) => {
  const env = setup(t, { files: { [ids.general]: all } });
  env.put(`export/attachments/${ids.general}/${messages.attachment.attachments[0].id}-planta baixa.png`, 'abcd');
  const { sent, problems } = await env.run();
  assert.deepEqual(problems, []);
  assert.equal(sent, all.length - 1);
  assert.deepEqual(env.records(ids.general).map((item) => item.oldId), all.filter((item) => item.type !== 7).map((item) => item.id));
  const sends = env.rest.calls.filter((call) => call.method === 'POST' && call.route.startsWith('/webhooks/'));
  assert.ok(sends.every(({ options }) => options.auth === false && options.query.get('wait') === 'true'));
  assert.ok(sends.every(({ options }) => JSON.stringify(options.body.allowed_mentions) === '{"parse":[]}'));
  assert.equal(env.posted.flatMap((item) => item.uploads)[0].name, 'planta baixa.png');
  const total = env.posted.length;
  await env.run();
  assert.equal(env.posted.length, total);
});

test('retomada após queda no meio de uma mensagem dividida envia só o que falta', async (t) => {
  const env = setup(t, { files: { [ids.general]: [messages.plain, messages.long, messages.mentions] } });
  await env.run();
  const complete = env.posted.map((item) => item.content);
  assert.equal(complete.length, 4);
  // Volta ao instante em que a primeira parte de `long` foi publicada, mas não registrada.
  env.posted.length = 2;
  env.put(`state-messages/${ids.general}.jsonl`, `${JSON.stringify(env.records(ids.general)[0])}\n{"oldId":"10`);
  await env.run();
  assert.deepEqual(env.posted.map((item) => item.content), complete);
  assert.equal(env.records(ids.general)[1].newIds.length, 2);
});

test('erro 5xx depois de publicar não duplica; o token não aparece', async (t) => {
  let failures = 0;
  const env = setup(t, {
    files: { [ids.general]: [messages.plain] },
    onSend: ({ before }) => { if (!before && failures++ === 0) throw apiError(502, 0, `falhou /webhooks/777/${TOKEN}`); },
  });
  assert.deepEqual((await env.run()).problems, []);
  assert.equal(env.posted.length, 1);

  const broken = setup(t, {
    files: { [ids.general]: [messages.plain] },
    onSend: () => { throw apiError(403, 0, `falhou /webhooks/777/${TOKEN}`); },
  });
  const { problems } = await broken.run();
  assert.match(problems[0], /interrompido: falhou \/webhooks\/777\/\*\*\*/);
  assert.ok(!broken.logs.join().includes(TOKEN));
});

test('aborta se state-messages foi perdido', async (t) => {
  const env = setup(t, { files: { [ids.general]: [messages.plain, messages.mentions] } });
  await env.run();
  rmSync(join(env.dataDir, 'state-messages'), { recursive: true });
  const { problems } = await env.run();
  assert.match(problems[0], /não constam em state-messages/);
  assert.equal(env.posted.length, 2);
});

test('anexo recusado vira aviso, e username recusado vira Membro', async (t) => {
  const env = setup(t, {
    files: { [ids.general]: [messages.attachment, messages.reply] },
    onSend: ({ body, uploads, before }) => {
      if (before && uploads.length) throw apiError(413, 40005);
      if (before && body.username === 'Ana') throw Object.assign(apiError(400, 50035), { rawError: { errors: { username: {} } } });
    },
  });
  env.put(`export/attachments/${ids.general}/${messages.attachment.attachments[0].id}-planta baixa.png`, 'abcd');
  const { problems } = await env.run();
  assert.equal(problems.length, 2); // a primeira tentativa, com "Ana", também tem o anexo recusado
  assert.match(env.posted[0].content, /\*\*Ana\*\*\n\[anexo não reinserido: planta baixa\.png\]/);
  assert.equal(env.posted[0].author.username, 'Membro');
  assert.equal(env.records(ids.general).length, 2);
});

test('fórum: cria o post, usa thread_id depois e restaura arquivada e bloqueada', async (t) => {
  const post = { ...guildExport.threads[2], thread_metadata: { archived: true, locked: true } };
  const starter = { ...messages.plain, id: post.id };
  const env = setup(t, { files: { [post.id]: [starter, messages.long] }, threads: [post] });
  assert.deepEqual((await env.run({ channelIds: [ids.forum] })).problems, []);
  const newId = env.state().threads[post.id];
  assert.equal(env.posted[0].body.thread_name, 'Como instalo?');
  assert.deepEqual(env.posted[0].body.applied_tags, ['940']);
  assert.ok(env.posted.slice(1).every((item) => item.channel_id === newId && !item.body.thread_name));
  assert.deepEqual(env.newThreads.get(newId).thread_metadata, { archived: true, locked: true });
  assert.equal(env.rest.calls.at(-1).method, 'PATCH');

  // Queda logo após criar o post, antes de gravar qualquer coisa.
  const total = env.posted.length;
  env.posted.length = 1;
  env.newThreads.get(newId).thread_metadata = { archived: false, locked: false };
  rmSync(join(env.dataDir, 'state-messages'), { recursive: true });
  env.put('state.json', JSON.stringify({ ...env.state(), threads: {} }));
  await env.run({ channelIds: [ids.forum] });
  assert.equal(env.state().threads[post.id], newId);
  assert.equal(env.posted.length, total);
  assert.equal(env.newThreads.size, 1);
});

test('threads: a partir da mensagem nova e privada', async (t) => {
  const threads = guildExport.threads.slice(0, 2);
  const env = setup(t, {
    threads,
    files: { [ids.general]: [messages.withThread], [ids.privateThread]: [messages.reply], [ids.messageThread]: [messages.mentions] },
  });
  assert.deepEqual((await env.run()).problems, []);
  assert.equal(env.state().threads[ids.messageThread], env.posted[0].id);
  assert.equal(env.newThreads.get(env.state().threads[ids.privateThread]).type, 12);
  assert.ok([...env.newThreads.values()].every((thread) => thread.thread_metadata.archived));
});

test('valida state.json, servidor e canais antes de escrever', async (t) => {
  const env = setup(t);
  await assert.rejects(env.run({ newGuildId: '3' }), /outro servidor/);
  await assert.rejects(env.run({ channelIds: [ids.rules] }), /não está em state\.json/);
  env.put('state.json', JSON.stringify({ ...env.state(), channels: { [ids.general]: ids.general } }));
  await assert.rejects(env.run(), /não existe no servidor novo/);
  rmSync(join(env.dataDir, 'state.json'));
  await assert.rejects(env.run(), /state\.json não existe/);
  assert.ok(env.rest.calls.every((call) => call.method === 'GET' && !call.route.includes(OLD)));
});
