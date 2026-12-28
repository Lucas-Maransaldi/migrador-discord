import assert from 'node:assert/strict';
import { test } from 'node:test';
import { remapContent, toWebhookPayloads } from '../src/remap.js';
import { ids, messages, NEW, OLD } from './fixtures.js';

const empty = { newGuildId: NEW, roles: {}, channels: {}, threads: {}, tags: {}, emojis: {}, stickers: {}, webhooks: {} };
const mapped = { ...empty, roles: { [ids.member]: '911' }, channels: { [ids.news]: '924', [ids.general]: '921' }, emojis: { [ids.emoji]: '950' } };
const names = { roles: new Map([[ids.member, 'Membro']]), channels: new Map([[ids.news, 'novidades']]) };
const contentOf = (message, extra) => toWebhookPayloads(message, { state: empty, names, ...extra }).map(({ body }) => body.content).join('\n');

test('remapeia com mapa e usa nomes sem mapa', () => {
  const users = new Map([[ids.bruno, 'Bruno']]);
  const { content } = messages.mentions;
  assert.equal(remapContent(content, mapped, { ...names, users }),
    `Oi @Bruno, veja <#924> <@&911> <:festa:950> https://discord.com/channels/${NEW}/921`);
  assert.equal(remapContent(content, empty, { ...names, users }),
    `Oi @Bruno, veja #novidades @Membro :festa: https://discord.com/channels/${OLD}/${ids.general}/${messages.plain.id}`);
});

test('todo tipo de mensagem gera data, autor e allowed_mentions', () => {
  for (const message of Object.values(messages)) {
    for (const { body } of toWebhookPayloads(message, { state: empty, names })) {
      assert.deepEqual(body.allowed_mentions, { parse: [] });
      assert.ok(body.username);
      assert.ok((body.content ?? '').length <= 2000);
    }
    assert.match(contentOf(message), /^-# <t:1710081120:f>/);
  }
});

test('resposta, encaminhada, enquete, components, reações e embed', () => {
  assert.match(contentOf(messages.reply), /> Em resposta a \*\*Bruno\*\*: vamos marcar\?\nFechado, sexta às 10h\.\n-# Reações: 👍 3/);
  assert.match(contentOf(messages.deletedReply), /> Em resposta a uma mensagem apagada/);
  assert.match(contentOf(messages.forwarded), /Encaminhada:\*\ntexto encaminhado/);
  assert.match(contentOf(messages.poll), /Qual dia\?\*\*\n- Sexta: 2 voto\(s\)\n- Sábado: 0 voto/);
  assert.match(contentOf({ ...messages.poll, poll: { ...messages.poll.poll, results: undefined } }), /Sexta: votos desconhecidos/);
  assert.match(contentOf(messages.components), /texto em componente/);
  const [{ body }] = toWebhookPayloads(messages.embed, { state: empty, names });
  assert.equal(body.embeds[0].title, 'Aviso');
  assert.ok(!('type' in body.embeds[0]));
});

test('divide texto longo sem perder palavras', () => {
  const parts = toWebhookPayloads(messages.long, { state: empty, names }).map(({ body }) => body.content);
  assert.ok(parts.length > 1);
  assert.equal(parts.join(' ').match(/palavra/g).length, 450);
});

test('divide bloco de código fechando e reabrindo a cerca', () => {
  const code = Array.from({ length: 300 }, (_, i) => `linha ${i};`).join('\n');
  const parts = toWebhookPayloads({ ...messages.plain, content: `\`\`\`js\n${code}\n\`\`\`` }, { state: empty, names }).map(({ body }) => body.content);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.ok(part.length <= 2000);
    assert.equal(part.match(/```/g).length, 2);
  }
  assert.ok(parts[1].startsWith('```js\n'));
  assert.equal(parts.join('\n').match(/linha \d+;/g).length, 300);
});

test('texto sem espaços não quebra emoji nem trava', () => {
  for (const content of ['😀'.repeat(1500), '`'.repeat(4000)]) {
    const parts = toWebhookPayloads({ ...messages.plain, content }, { state: empty, names }).map(({ body }) => body.content);
    assert.ok(parts.every((part) => part.length <= 2000 && part.isWellFormed()));
  }
});

test('anexos: até 10 por envio, e arquivo grande sozinho', () => {
  const file = (n, size) => ({ id: String(n), filename: `${n}.png`, size });
  const attachments = [...Array.from({ length: 12 }, (_, i) => file(i, 1)), file(12, 30 * 1024 * 1024)];
  const payloads = toWebhookPayloads({ ...messages.plain, attachments }, { state: empty, names });
  assert.deepEqual(payloads.map((payload) => payload.attachments.length), [10, 2, 1]);
});
