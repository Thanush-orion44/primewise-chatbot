import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { FileStore, MemoryStore } from '../src/store';
import { SupabaseStore } from '../src/supabase-store';
import { buildForm, validateForm } from '../src/workflow/forms';
import { CompositeNotifier, WebhookNotifier } from '../src/notifier';
import { act, driver, ids, makeConfig, makeDeps, NOW, RecordingNotifier, say } from './helpers';

const good = {
  name: 'Asha Rao',
  email: 'Asha@Example.com',
  phone: '+91 98765 43210',
  company: 'Rao Foods',
  topic: 'membership',
  message: 'Interested in Builder',
  consentFollowUp: true,
  consentMarketing: false,
  website: '',
};

async function toMeetingForm(store = new MemoryStore(() => NOW), notifier = new RecordingNotifier()) {
  const d = driver(makeDeps({ store, notifier }));
  await d.send(act('role:founder'));
  await d.send(act('goal:networking'));
  const form = await d.send(act('next:meeting'));
  return { d, store, notifier, form };
}

describe('phase 3: meeting request + lead capture', () => {
  it('sends meeting requests to the team calendar link instead of a form', async () => {
    const { d, form } = await toMeetingForm();
    expect(d.conv.state).toBe('MEETING_COLLECT');
    expect(form.form).toBeUndefined();
    const book = form.buttons?.find((b) => b.url === 'https://cal.id/reshubansal/pfc');
    expect(book?.label).toBe("Let's schedule a meeting");
    expect(book?.style).toBe('primary');
  });

  it('saves lead, consent, meeting and notifies the team; confirms only after saving', async () => {
    const { d, store, notifier } = await toMeetingForm();
    const r = await d.send({ type: 'form', formId: 'meeting', values: good });
    expect(d.conv.state).toBe('MEETING_CONFIRM');
    expect(d.conv.leadStatus).toBe('captured');

    const [lead] = store.listLeads();
    expect(lead).toMatchObject({ email: 'asha@example.com', name: 'Asha Rao', phone: '+919876543210', role: 'founder', goal: 'networking', source: 'meeting', status: 'captured' });
    expect(store.listConsents().map((c) => c.purpose)).toEqual(['follow_up']);
    expect(store.listConsents()[0]?.textVersion).toMatch(/^v1-/);
    const [m] = store.listMeetings();
    expect(m).toMatchObject({ topic: 'membership', status: 'requested' });

    expect(notifier.events).toHaveLength(1);
    expect(notifier.events[0]).toMatchObject({ type: 'meeting_request', email: 'asha@example.com' });
    expect(r.text).toMatch(/Thanks, Asha/);
    expect(r.text).toMatch(/not a confirmed slot/);
    expect(r.text).toMatch(/Reference: PW-[0-9A-F]{8}/);
  });

  it('records marketing consent only when ticked', async () => {
    const { d, store } = await toMeetingForm();
    await d.send({ type: 'form', formId: 'meeting', values: { ...good, consentMarketing: true } });
    expect(store.listConsents().map((c) => c.purpose).sort()).toEqual(['follow_up', 'marketing']);
  });

  it('rejects submissions without consent and keeps what the visitor typed', async () => {
    const { d, store } = await toMeetingForm();
    const r = await d.send({ type: 'form', formId: 'meeting', values: { ...good, consentFollowUp: false } });
    expect(d.conv.state).toBe('MEETING_COLLECT');
    expect(r.form?.errors?.['consentFollowUp']).toBeTruthy();
    expect(r.form?.values?.['name']).toBe('Asha Rao');
    expect(store.listLeads()).toHaveLength(0);
  });

  it.each([
    [{ email: 'not-an-email' }, 'email'],
    [{ name: 'A' }, 'name'],
    [{ phone: '123' }, 'phone'],
    [{ topic: 'hack' }, 'topic'],
  ])('field validation %j', async (patch, field) => {
    const { d, store } = await toMeetingForm();
    const r = await d.send({ type: 'form', formId: 'meeting', values: { ...good, ...patch } });
    expect(r.form?.errors?.[field]).toBeTruthy();
    expect(store.listLeads()).toHaveLength(0);
  });

  it.each([
    ['9876543210', '+919876543210'],
    ['98765 43210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
  ])('accepts Indian mobile %s and stores %s', async (input, stored) => {
    const { d, store } = await toMeetingForm();
    await d.send({ type: 'form', formId: 'meeting', values: { ...good, phone: input } });
    expect(store.listLeads()[0]?.phone).toBe(stored);
  });

  it.each([['5876543210'], ['98765'], ['98765432101'], ['abcdefghij'], ['+1 415 555 0132'], ['']])('rejects phone %j', async (input) => {
    const { d, store } = await toMeetingForm();
    const r = await d.send({ type: 'form', formId: 'meeting', values: { ...good, phone: input } });
    expect(r.form?.errors?.phone).toBeTruthy();
    expect(store.listLeads()).toHaveLength(0);
  });

  it('every form asks for the phone number as a required field', async () => {
    for (const kind of ['meeting', 'handoff', 'application', 'event'] as const) {
      const f = buildForm(kind).fields.find((x) => x.name === 'phone');
      expect(f?.required, kind).toBe(true);
    }
  });

  it('silently drops honeypot submissions without storing anything', async () => {
    const { d, store, notifier } = await toMeetingForm();
    const r = await d.send({ type: 'form', formId: 'meeting', values: { ...good, website: 'http://spam.example' } });
    expect(r.text).toMatch(/Thanks/);
    expect(store.listLeads()).toHaveLength(0);
    expect(notifier.events).toHaveLength(0);
  });

  it('ignores a form posted for the wrong state', async () => {
    const d = driver();
    const r = await d.send({ type: 'form', formId: 'meeting', values: good });
    expect(d.conv.state).toBe('WELCOME');
    expect(ids(r)).toContain('role:founder');
  });

  it('does not claim success when the database write fails', async () => {
    const store = new MemoryStore(() => NOW);
    vi.spyOn(store, 'upsertLead').mockRejectedValue(new Error('db down'));
    const logError = vi.fn();
    const d = driver(makeDeps({ store, logError }));
    await d.send(act('next:meeting'));
    const r = await d.send({ type: 'form', formId: 'meeting', values: good });
    expect(r.text).toMatch(/couldn't save/);
    expect(r.text).not.toMatch(/Thanks/);
    expect(d.conv.state).toBe('MEETING_COLLECT');
    expect(r.form?.values?.['email']).toBe('Asha@Example.com');
    expect(logError).toHaveBeenCalled();
  });

  it('still confirms when only the notification fails (record is saved)', async () => {
    const notifier = { notify: vi.fn().mockRejectedValue(new Error('slack down')) };
    const store = new MemoryStore(() => NOW);
    const d = driver(makeDeps({ store, notifier, logError: () => {} }));
    await d.send(act('next:meeting'));
    const r = await d.send({ type: 'form', formId: 'meeting', values: good });
    expect(r.text).toMatch(/Thanks/);
    expect(store.listMeetings()).toHaveLength(1);
  });

  it('a repeat visitor updates the same lead instead of duplicating it', async () => {
    const store = new MemoryStore(() => NOW);
    for (let i = 0; i < 2; i++) {
      const d = driver(makeDeps({ store }));
      await d.send(act('next:meeting'));
      await d.send({ type: 'form', formId: 'meeting', values: { ...good, name: i ? 'Asha R. Rao' : 'Asha Rao' } });
    }
    expect(store.listLeads()).toHaveLength(1);
    expect(store.listLeads()[0]?.name).toBe('Asha R. Rao');
    expect(store.listMeetings()).toHaveLength(2);
  });

  it('a lead that already progressed is not downgraded', async () => {
    const store = new MemoryStore(() => NOW);
    await store.upsertLead({ email: 'asha@example.com', name: 'Asha', source: 'membership', status: 'converted', conversationId: 'x' });
    await store.upsertLead({ email: 'ASHA@example.com', name: 'Asha', source: 'meeting', status: 'captured', conversationId: 'y' });
    expect((await store.findLeadByEmail('asha@example.com'))?.status).toBe('converted');
  });
});

describe('phase 3: human handoff', () => {
  it('shows contact details plus a message form that creates a ticket', async () => {
    const store = new MemoryStore(() => NOW);
    const notifier = new RecordingNotifier();
    const d = driver(makeDeps({ store, notifier }));
    const contact = await d.send(act('human'));
    expect(ids(contact)).toContain('next:message');
    const form = await d.send(act('next:message'));
    expect(d.conv.state).toBe('HANDOFF_COLLECT');
    expect(form.form?.id).toBe('handoff');
    const r = await d.send({
      type: 'form',
      formId: 'handoff',
      values: { name: 'Ravi K', email: 'ravi@example.com', phone: '9123456780', reason: 'payment', message: 'My payment failed twice', consentFollowUp: true },
    });
    expect(d.conv.state).toBe('HANDOFF_CONFIRM');
    expect(store.listTickets()[0]).toMatchObject({ reason: 'payment', status: 'open' });
    expect(notifier.events[0]).toMatchObject({ type: 'support_ticket', reason: 'payment' });
    expect(r.text).toMatch(/passed your message/);
  });

  it('requires a message', () => {
    const v = validateForm('handoff', { name: 'Ravi K', email: 'r@e.com', reason: 'payment', message: '', consentFollowUp: true });
    expect(v.ok).toBe(false);
  });
});

describe('transcripts via the API', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
  });

  it('logs what the visitor typed, unmasked, so the team can read the full chat', async () => {
    const store = new MemoryStore(() => NOW);
    app = await buildApp({ config: makeConfig(), deps: makeDeps({ store }) });
    const first = (await app.inject({ method: 'POST', url: '/api/chat', payload: { input: { type: 'start' } } })).json();
    await app.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { conversationId: first.conversationId, input: { type: 'text', text: 'my email is asha@example.com' } },
    });
    const all = store.listMessages(first.conversationId).map((m) => m.text).join('\n');
    expect(all).toContain('asha@example.com');
  });

  it('returns 503 when conversation state cannot be saved', async () => {
    const store = new MemoryStore(() => NOW);
    vi.spyOn(store, 'saveConversation').mockRejectedValue(new Error('db down'));
    app = await buildApp({ config: makeConfig(), deps: makeDeps({ store }) });
    const res = await app.inject({ method: 'POST', url: '/api/chat', payload: { input: { type: 'start' } } });
    expect(res.statusCode).toBe(503);
  });

  it('does not fail a reply when transcript logging fails', async () => {
    const store = new MemoryStore(() => NOW);
    vi.spyOn(store, 'appendMessage').mockRejectedValue(new Error('db down'));
    app = await buildApp({ config: makeConfig(), deps: makeDeps({ store, logError: () => {} }) });
    const res = await app.inject({ method: 'POST', url: '/api/chat', payload: { input: { type: 'start' } } });
    expect(res.statusCode).toBe(200);
  });
});

describe('FileStore', () => {
  it('persists across restarts', async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'pf-')), 'store.json');
    const a = new FileStore(file, () => NOW);
    await a.upsertLead({ email: 'a@b.co', name: 'A B', source: 'meeting', status: 'captured', conversationId: 'c' });
    a.flush();
    expect(JSON.parse(readFileSync(file, 'utf8')).leads).toHaveLength(1);
    const b = new FileStore(file, () => NOW);
    expect((await b.findLeadByEmail('A@B.co'))?.name).toBe('A B');
  });
});

describe('SupabaseStore (mocked PostgREST)', () => {
  const mk = (responses: unknown[]) => {
    const fetchImpl = vi.fn();
    for (const r of responses) fetchImpl.mockResolvedValueOnce(new Response(r === null ? '' : JSON.stringify(r), { status: 200 }));
    return { fetchImpl, store: new SupabaseStore('https://x.supabase.co/', 'svc-key', fetchImpl as unknown as typeof fetch, () => NOW) };
  };

  it('upserts conversations with the service key', async () => {
    const { fetchImpl, store } = mk([null]);
    await store.saveConversation({ id: 'c1', state: 'WELCOME', leadStatus: 'new', turnCount: 1, createdAt: 't', updatedAt: 't' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://x.supabase.co/rest/v1/conversations?on_conflict=id');
    expect((init as RequestInit).headers).toMatchObject({ apikey: 'svc-key', authorization: 'Bearer svc-key', prefer: 'resolution=merge-duplicates,return=minimal' });
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ id: 'c1', state: 'WELCOME' });
  });

  it('reads a conversation back and returns null when absent', async () => {
    const conv = { id: 'c1', state: 'FAQ' };
    expect(await mk([[{ data: conv }]]).store.getConversation('c1')).toEqual(conv);
    expect(await mk([[]]).store.getConversation('c2')).toBeNull();
  });

  it('upserts a lead by email, keeping the furthest status', async () => {
    const existing = { id: 'L1', email: 'a@b.co', name: 'A', source: 'membership', status: 'converted', conversation_id: 'c0', created_at: 'T0', updated_at: 'T0' };
    const { fetchImpl, store } = mk([[existing], [{ ...existing, status: 'converted', name: 'A B' }]]);
    const lead = await store.upsertLead({ email: 'A@B.co', name: 'A B', source: 'meeting', status: 'captured', conversationId: 'c1' });
    expect(lead.status).toBe('converted');
    const [url, init] = fetchImpl.mock.calls[1]!;
    expect(url).toContain('/leads?on_conflict=email');
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body).toMatchObject({ email: 'a@b.co', status: 'converted', created_at: 'T0' });
  });

  it('url-encodes lookups (no injection through email)', async () => {
    const { fetchImpl, store } = mk([[]]);
    await store.findLeadByEmail('a@b.co&select=*');
    expect(fetchImpl.mock.calls[0]![0]).toContain('email=eq.a%40b.co%26select%3D*');
  });

  it('throws on HTTP errors so the engine can refuse to confirm', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('boom', { status: 500 }));
    const store = new SupabaseStore('https://x.supabase.co', 'k', fetchImpl as unknown as typeof fetch);
    await expect(store.createTicket({ conversationId: 'c', email: 'a@b.co', name: 'A', reason: 'general', message: 'm' })).rejects.toThrow('HTTP 500');
  });
});

describe('WebhookNotifier', () => {
  it('signs the body with HMAC-SHA256 when a secret is set', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('ok'));
    await new WebhookNotifier('https://hook.example/x', 'sekret', fetchImpl as unknown as typeof fetch).notify({
      type: 'meeting_request', reference: 'PW-1', name: 'A', email: 'a@b.co', topic: 'other',
    });
    const [, init] = fetchImpl.mock.calls[0]!;
    const { createHmac } = await import('node:crypto');
    const sig = createHmac('sha256', 'sekret').update((init as RequestInit).body as string).digest('hex');
    expect((init as RequestInit).headers).toMatchObject({ 'x-pf-signature': sig });
  });

  it('CompositeNotifier isolates failures between channels', async () => {
    const ok = { notify: vi.fn().mockResolvedValue(undefined) };
    const bad = { notify: vi.fn().mockRejectedValue(new Error('x')) };
    const onError = vi.fn();
    await new CompositeNotifier([bad, ok], onError).notify({ type: 'payment_confirmed', email: 'a@b.co', orderId: '1' });
    expect(ok.notify).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
  });
});
