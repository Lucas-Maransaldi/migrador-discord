import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderHeader, renderMessage } from '../src/markdown.js';
import { guildExport, ids, messages } from './fixtures.js';

const byId = (list) => new Map(list.map(({ id, name }) => [id, name]));
const ctx = {
  users: new Map([[ids.ana, 'Ana'], [ids.bruno, 'Bruno']]),
  roles: byId(guildExport.roles),
  channels: byId(guildExport.channels),
  attachmentPath: (a) => `../../attachments/123/${a.id}-${a.filename}`,
};
const render = (message) => renderMessage(message, ctx);
const HEAD = '**Ana** · 2024-03-10 14:32 UTC\n\n';

test('cabeçalho de canal e de thread', () => {
  const general = guildExport.channels.find((c) => c.id === ids.general);
  assert.equal(renderHeader(general, { category: 'Comunidade' }),
    `# geral\n\n- **ID:** ${ids.general}\n- **Categoria:** Comunidade\n- **Tipo:** texto\n- **Tópico:** Conversa livre\n\n---\n\n`);
  const header = renderHeader(guildExport.threads[0], { parent: general });
  assert.match(header, /\*\*Canal:\*\* geral\n- \*\*Tipo:\*\* thread privada/);
  assert.doesNotMatch(header, /Categoria|Tópico/);
});

test('comum', () => assert.equal(render(messages.plain), '**Bruno** · 2024-03-10 14:32 UTC\n\nvamos marcar?\n\n'));

test('resposta com reação', () => assert.equal(render(messages.reply),
  `${HEAD}> Em resposta a **Bruno**: vamos marcar?\n\nFechado, sexta às 10h.\n\nReações: 👍 3\n\n`));

test('resposta a mensagem apagada ou não carregada', () => {
  assert.match(render(messages.deletedReply), /> .*mensagem original apagada\n\nrespondi algo apagado/);
  assert.match(render({ ...messages.deletedReply, referenced_message: undefined }), /mensagem original indisponível/);
});

test('encaminhada, com anexo', () => {
  assert.equal(render(messages.forwarded), `${HEAD}> **Encaminhada**\n> \n> texto encaminhado\n\n`);
  const message = { content: 'x', attachments: messages.attachment.attachments };
  assert.match(render({ ...messages.forwarded, message_snapshots: [{ message }] }), /^> \[planta baixa\.png\]\(/m);
});

test('anexo com link codificado', () => {
  const [attachment] = messages.attachment.attachments;
  assert.equal(render(messages.attachment), `${HEAD}[planta baixa.png](../../attachments/123/${attachment.id}-planta%20baixa.png)\n\n`);
  const odd = render({ ...messages.attachment, attachments: [{ id: '1', filename: 'a](b) #1%\ud800.png' }] });
  assert.ok(odd.includes('[a\\](b) #1%'));
  assert.ok(odd.includes('/1-a%5D%28b%29%20%231%25%EF%BF%BD.png)'));
  assert.match(renderMessage(messages.attachment, { ...ctx, attachmentPath: () => null }), /planta baixa\.png \(arquivo não salvo\)/);
});

test('embed', () => assert.equal(render(messages.embed),
  `${HEAD}> **Aviso**\n> \n> https://example.com\n> \n> Descrição\n> \n> **Campo:** Valor\n\n`));

test('enquete: votos, zero e desconhecidos', () => {
  assert.equal(render(messages.poll), `${HEAD}**Enquete:** Qual dia?\n\n- Sexta: 2 votos\n- Sábado: 0 votos\n\n`);
  const unknown = render({ ...messages.poll, poll: { ...messages.poll.poll, results: undefined } });
  assert.match(unknown, /Sexta: votos desconhecidos\n- Sábado: votos desconhecidos/);
});

test('components aninhados', () => {
  assert.equal(render(messages.components), `${HEAD}texto em componente\n\n`);
  const section = { type: 9, components: [{ type: 10, content: 'seção' }], accessory: { type: 2, label: 'Abrir', url: 'https://example.com' } };
  assert.match(render({ ...messages.components, components: [{ type: 17, components: [section] }] }), /seção\n\nAbrir\n\nhttps:\/\/example\.com/);
});

test('sistema', () => {
  assert.equal(render(messages.system), '*Ana · 2024-03-10 14:32 UTC · entrou no servidor*\n\n');
  assert.match(render({ ...messages.system, type: 999 }), /tipo 999/);
});

test('mensagem longa e a que abriu thread ficam inteiras', () => {
  assert.equal(render(messages.long), `${HEAD}${messages.long.content}\n\n`);
  assert.equal(render(messages.withThread), `${HEAD}esta mensagem abriu uma thread\n\n`);
});

test('menções, emojis e horários', () => {
  assert.match(render(messages.mentions), /Oi @Bruno, veja #novidades @Membro :festa: https:\/\/discord\.com/);
  assert.match(renderMessage(messages.mentions), new RegExp(`Oi @Bruno, veja #canal ${ids.news} @cargo ${ids.member}`));
  assert.match(renderMessage({ content: '<@!5> <a:oi:6> <t:0:R> <t:99999999999999999>' }), /@usuário 5 :oi: 1970-01-01 00:00 UTC data desconhecida/);
});

test('campos ausentes não lançam erro', () => {
  assert.match(renderMessage({}), /autor desconhecido.*data desconhecida/);
  assert.match(renderHeader({ id: '1' }), /^# 1\n/);
  renderMessage({
    message_snapshots: [{}], embeds: [{}, { fields: [{}] }], components: [{}], poll: {}, attachments: [{}],
    reactions: [{}], sticker_items: [{}], referenced_message: {},
  });
  renderMessage({ poll: { answers: [{}] }, message_snapshots: [{ message: null }] });
});
