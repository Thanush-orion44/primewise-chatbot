import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { MemoryStore } from '../src/store';
import { buildTranscriptDocx } from '../src/transcript-docx';
import { parseRange } from '../src/transcript-range';
import { describeAction } from '../src/transcripts';
import { makeConfig, makeDeps, NOW } from './helpers';

const TOKEN = 'a-long-admin-token-0123456789';
let app: FastifyInstance | undefined;
afterEach(async () => app?.close());

const docText = (buf: Buffer): string => strFromU8(unzipSync(new Uint8Array(buf))['word/document.xml']!);
const chat = (a: FastifyInstance, body: unknown) => a.inject({ method: 'POST', url: '/api/chat', payload: body as object });

describe('chat log', () => {
  it('describes button presses in plain words', async () => {
    const deps = makeDeps();
    expect(await describeAction('role:founder', deps)).toBe("Pressed: I'm a founder");
    expect(await describeAction('next:meeting', deps)).toBe("Pressed: Let's schedule a meeting");
    expect(await describeAction('plan:builder', deps)).toMatch(/Builder/);
    expect(await describeAction('goal:networking', deps)).toMatch(/^Pressed: .+/);
    expect(await describeAction('menu', deps)).toBe('Pressed: Main menu');
  });

  it('parses IST date ranges, inclusive of the end day, and rejects bad ones', () => {
    const r = parseRange({ from: '2026-11-01', to: '2026-11-04' }, NOW)!;
    expect(r.from).toBe('2026-10-31T18:30:00.000Z');
    expect(r.to).toBe('2026-11-04T18:30:00.000Z');
    expect(parseRange({}, NOW)).not.toBeNull();
    expect(parseRange({ from: 'yesterday' }, NOW)).toBeNull();
    expect(parseRange({ from: '2026-11-05', to: '2026-11-01' }, NOW)).toBeNull();
    expect(parseRange({ from: '2026-01-01', to: '2026-11-01' }, NOW)).toBeNull();
  });

  it('logs a whole conversation and exports it as a Word file', async () => {
    const store = new MemoryStore(() => NOW);
    app = await buildApp({ config: makeConfig({ ADMIN_TOKEN: TOKEN }), deps: makeDeps({ store }) });
    const first = (await chat(app, { input: { type: 'start' } })).json();
    const id = first.conversationId as string;
    await chat(app, { conversationId: id, input: { type: 'action', id: 'role:founder' } });
    await chat(app, { conversationId: id, input: { type: 'text', text: 'my email is asha@example.com, what is chapter connect?' } });

    const day = NOW.toISOString().slice(0, 10);
    const res = await app.inject({ method: 'GET', url: `/admin/transcripts.docx?from=${day}&to=${day}`, headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/wordprocessingml/);
    expect(res.headers['content-disposition']).toMatch(/riya-chats-.*\.docx/);
    const xml = docText(res.rawPayload);
    expect(xml).toContain("Pressed: I&apos;m a founder");
    expect(xml).toContain('Riya');
    expect(xml).toContain('Visitor');
    expect(xml).toContain('what is chapter connect');
    expect(xml).toContain('asha@example.com');

    const json = (await app.inject({ method: 'GET', url: `/admin/transcripts?from=${day}&to=${day}`, headers: { authorization: `Bearer ${TOKEN}` } })).json();
    expect(json.count).toBe(1);
    expect(json.conversations[0].role).toBe('founder');
    expect(json.conversations[0].messages.length).toBeGreaterThanOrEqual(6);
  });

  it('shows the form details and the same reference the visitor was given', async () => {
    const store = new MemoryStore(() => NOW);
    app = await buildApp({ config: makeConfig({ ADMIN_TOKEN: TOKEN }), deps: makeDeps({ store }) });
    const id = ((await chat(app, { input: { type: 'start' } })).json()).conversationId as string;
    await chat(app, { conversationId: id, input: { type: 'action', id: 'human' } });
    await chat(app, { conversationId: id, input: { type: 'action', id: 'next:message' } });
    const done = (
      await chat(app, {
        conversationId: id,
        input: { type: 'form', formId: 'handoff', values: { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9123456780', reason: 'payment', message: 'My payment failed', consentFollowUp: true } },
      })
    ).json();
    const reference = /PW-[0-9A-F]{8}/.exec(done.reply.text)?.[0] as string;
    expect(reference).toBeTruthy();

    const day = NOW.toISOString().slice(0, 10);
    const res = await app.inject({ method: 'GET', url: `/admin/transcripts.docx?from=${day}&to=${day}`, headers: { authorization: `Bearer ${TOKEN}` } });
    const xml = docText(res.rawPayload);
    for (const v of ['Ravi Kumar', 'ravi@example.com', '9123456780', 'Payment or checkout problem', 'My payment failed']) expect(xml).toContain(v);
    expect(xml).toContain(reference);
    expect(xml).toContain('Reference given to visitor');
  });

  it('every time the chat is opened it becomes its own conversation, even if the tab kept the old id', async () => {
    const store = new MemoryStore(() => NOW);
    app = await buildApp({ config: makeConfig({ ADMIN_TOKEN: TOKEN }), deps: makeDeps({ store }) });
    const a = (await chat(app, { input: { type: 'start' } })).json();
    await chat(app, { conversationId: a.conversationId, input: { type: 'action', id: 'role:founder' } });
    // Page reload: the widget still holds the old id and sends start again.
    const b = (await chat(app, { conversationId: a.conversationId, input: { type: 'start' } })).json();
    expect(b.conversationId).not.toBe(a.conversationId);
    await chat(app, { conversationId: b.conversationId, input: { type: 'action', id: 'role:investor' } });

    const day = NOW.toISOString().slice(0, 10);
    const json = (await app.inject({ method: 'GET', url: `/admin/transcripts?from=${day}&to=${day}`, headers: { authorization: `Bearer ${TOKEN}` } })).json();
    expect(json.count).toBe(2);
    expect(json.conversations.map((c: { role: string }) => c.role).sort()).toEqual(['founder', 'investor']);
  });

  it('splits older logs that reused one conversation id for several visits', async () => {
    const store = new MemoryStore(() => NOW);
    const at = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString();
    const rows = [
      ['user', '[start]', 0], ['bot', 'Hi', 0], ['user', "Pressed: I'm a founder", 1], ['bot', 'Thanks. Reference: PW-26B6B9C5', 2],
      ['user', 'Opened the chat', 20], ['bot', 'Hi again', 20], ['user', "Pressed: I'm an investor", 21],
    ] as const;
    for (const [role, text, m] of rows) await store.appendMessage({ conversationId: 'c1', role, text, at: at(m) });
    const list = await store.listTranscripts({ from: at(-1), to: at(60) });
    expect(list).toHaveLength(2);
    expect(list.map((t) => t.role)).toEqual(['founder', 'investor']);
    expect(list[0]!.refs).toEqual(['PW-26B6B9C5']);
    expect(list[1]!.segment).toBe(2);
    expect(list[1]!.messages).toHaveLength(3);
  });

  it('needs the admin token and a valid range', async () => {
    app = await buildApp({ config: makeConfig({ ADMIN_TOKEN: TOKEN }), deps: makeDeps() });
    expect((await app.inject({ method: 'GET', url: '/admin/transcripts.docx' })).statusCode).toBe(401);
    const bad = await app.inject({ method: 'GET', url: '/admin/transcripts.docx?from=nope', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(bad.statusCode).toBe(400);
  });

  it('builds a valid empty document', async () => {
    const buf = await buildTranscriptDocx([], { rangeLabel: 'x', goalLabel: () => undefined });
    expect(docText(buf)).toContain('No conversations in this period.');
  });
});
