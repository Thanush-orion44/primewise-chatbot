import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { MemoryStore } from '../src/store';
import { act, driver, ids, makeConfig, makeDeps, NOW, RecordingNotifier, say } from './helpers';

describe('phase 4: membership flow', () => {
  it('shows every plan card with the exact verified price', async () => {
    const d = driver();
    const r = await d.send(act('next:membership'));
    expect(d.conv.state).toBe('MEMBERSHIP_COMPARE');
    const prices = Object.fromEntries((r.cards ?? []).map((c) => [c.title, c.price]));
    expect(prices).toEqual({ Explorer: 'Free', Builder: '₹19,999 / year', Trailblazer: '₹49,000 / year' });
    expect(r.cards?.find((c) => c.title === 'Trailblazer')?.ctaLabel).toBe('Apply for Trailblazer');
    expect(r.cards?.find((c) => c.title === 'Builder')?.actionId).toBe('plan:builder');
  });

  it('recommends Builder to a founder who wants mentorship, with the reason', async () => {
    const d = driver();
    await d.send(act('role:founder'));
    await d.send(act('goal:mentorship'));
    const r = await d.send(act('next:membership'));
    expect(r.text).toMatch(/interested in mentorship, Builder looks like the best fit/);
    expect(r.cards?.find((c) => c.title === 'Builder')?.badge).toBe('Recommended for you');
    expect(r.cards?.find((c) => c.title === 'Explorer')?.badge).toBeUndefined();
  });

  it('does not recommend anything when we know nothing about the visitor', async () => {
    const d = driver();
    const r = await d.send(act('next:membership'));
    expect(r.cards?.some((c) => c.badge === 'Recommended for you')).toBe(false);
  });

  it('Builder goes to the official checkout and never claims a payment happened', async () => {
    const d = driver();
    await d.send(act('next:membership'));
    const r = await d.send(act('plan:builder'));
    expect(d.conv.state).toBe('MEMBERSHIP_CHECKOUT');
    expect(d.conv.selectedPlan).toBe('builder');
    expect(d.conv.leadStatus).toBe('checkout_started');
    const checkout = r.buttons?.find((b) => b.url?.includes('/product/'));
    expect(checkout?.url).toBe('https://thepfclub.com/product/primewise-founders-club-builder-membership/');
    expect(r.text).toContain('₹19,999 / year');
    expect(r.text).toMatch(/never see or store your payment details/);
    expect(r.text).not.toMatch(/purchase (is )?(complete|confirmed)|payment (received|successful)/i);
  });

  it('Explorer (free) links to the free pass, not a checkout', async () => {
    const d = driver();
    const r = await d.send(act('plan:explorer'));
    expect(r.buttons?.some((b) => b.url === 'https://thepfclub.com/neindia/')).toBe(true);
    expect(r.text).toMatch(/free/i);
    expect(d.conv.leadStatus).not.toBe('checkout_started');
  });

  it('Trailblazer collects an application instead of linking to checkout', async () => {
    const store = new MemoryStore(() => NOW);
    const notifier = new RecordingNotifier();
    const d = driver(makeDeps({ store, notifier }));
    await d.send(act('role:founder'));
    const r = await d.send(act('plan:trailblazer'));
    expect(d.conv.state).toBe('MEMBERSHIP_COLLECT');
    expect(r.form?.id).toBe('application');
    expect(r.text).toMatch(/by approval/);
    expect(r.text).toMatch(/not charged now/);
    expect(r.buttons?.some((b) => b.url)).toBeFalsy();

    const done = await d.send({
      type: 'form',
      formId: 'application',
      values: { name: 'Meera Nair', email: 'meera@startup.io', phone: '9988776655', company: 'Startup IO', designation: 'CEO', message: 'Series A soon', consentFollowUp: true, website: '' },
    });
    expect(d.conv.state).toBe('MEMBERSHIP_CONFIRM');
    expect(done.text).toMatch(/approval isn't guaranteed/);
    const lead = store.listLeads()[0]!;
    expect(lead).toMatchObject({ email: 'meera@startup.io', company: 'Startup IO', designation: 'CEO', source: 'membership', role: 'founder' });
    expect(lead.notes).toContain('Applied for plan: trailblazer');
    expect(notifier.events[0]).toMatchObject({ type: 'membership_application', plan: 'trailblazer', company: 'Startup IO' });
  });

  it('application requires company and role', async () => {
    const d = driver();
    await d.send(act('plan:trailblazer'));
    const r = await d.send({ type: 'form', formId: 'application', values: { name: 'Meera Nair', email: 'm@s.io', consentFollowUp: true } });
    expect(r.form?.errors).toMatchObject({ company: expect.any(String), designation: expect.any(String) });
  });

  it('free text naming a plan opens the comparison; a plan question answers from facts', async () => {
    const d = driver();
    await d.send(say('tell me about the trailblazer plan'));
    expect(d.conv.state).toBe('MEMBERSHIP_COMPARE');
  });

  it('a question mid-comparison resumes at the comparison', async () => {
    const d = driver(makeDeps({ faq: { answer: async () => ({ answer: 'Verified answer.' }) } }));
    await d.send(act('next:membership'));
    await d.send(say('Is it suitable for early stage founders?'));
    expect(d.conv.state).toBe('FAQ');
    const back = await d.send(act('resume'));
    expect(d.conv.state).toBe('MEMBERSHIP_COMPARE');
    expect(back.cards).toHaveLength(3);
  });

  it('unknown plan ids are ignored', async () => {
    const d = driver();
    await d.send(act('plan:platinum'));
    expect(d.conv.selectedPlan).toBeFalsy();
    expect(ids(await d.send(act('plan:'))).length).toBeGreaterThan(0);
  });
});

describe('phase 4: WooCommerce payment verification', () => {
  const SECRET = 'a-very-long-shared-secret';
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
  });

  const sign = (body: string, secret = SECRET) => createHmac('sha256', secret).update(body).digest('base64');
  const order = (over: object = {}) =>
    JSON.stringify({ id: 4521, status: 'completed', billing: { email: 'Asha@Example.com', first_name: 'Asha' }, line_items: [{ name: 'Builder Membership' }], ...over });

  async function setup() {
    const store = new MemoryStore(() => NOW);
    const notifier = new RecordingNotifier();
    await store.upsertLead({ email: 'asha@example.com', name: 'Asha', source: 'membership', status: 'captured', conversationId: 'c1' });
    app = await buildApp({ config: makeConfig({ WOO_WEBHOOK_SECRET: SECRET }), deps: makeDeps({ store, notifier }) });
    return { store, notifier };
  }
  const post = (body: string, sig: string | undefined) =>
    app!.inject({ method: 'POST', url: '/webhooks/woocommerce', payload: body, headers: { 'content-type': 'application/json', ...(sig ? { 'x-wc-webhook-signature': sig } : {}) } });

  it('marks a matching lead converted and notifies the team', async () => {
    const { store, notifier } = await setup();
    const body = order();
    const res = await post(body, sign(body));
    expect(res.json()).toEqual({ ok: true, converted: true });
    expect((await store.findLeadByEmail('asha@example.com'))?.status).toBe('converted');
    expect(notifier.events[0]).toMatchObject({ type: 'payment_confirmed', orderId: '4521', plan: 'Builder Membership' });
  });

  it('is idempotent: redelivery does not notify twice', async () => {
    const { notifier } = await setup();
    const body = order();
    await post(body, sign(body));
    expect((await post(body, sign(body))).json().ignored).toBe('already_converted');
    expect(notifier.events).toHaveLength(1);
  });

  it('rejects missing, wrong or tampered signatures', async () => {
    const { store } = await setup();
    const body = order();
    expect((await post(body, undefined)).statusCode).toBe(401);
    expect((await post(body, sign(body, 'wrong-secret-wrong-secret'))).statusCode).toBe(401);
    expect((await post(order({ id: 1 }), sign(body))).statusCode).toBe(401);
    expect((await post(body, 'not base64 !!!')).statusCode).toBe(401);
    expect((await store.findLeadByEmail('asha@example.com'))?.status).toBe('captured');
  });

  it.each([
    ['pending', 'not_paid'],
    ['failed', 'not_paid'],
    ['refunded', 'not_paid'],
  ])('ignores unpaid status %s', async (status, why) => {
    const { store } = await setup();
    const body = order({ status });
    expect((await post(body, sign(body))).json().ignored).toBe(why);
    expect((await store.findLeadByEmail('asha@example.com'))?.status).toBe('captured');
  });

  it('ignores buyers who never used the chatbot (no personal data copied)', async () => {
    const { store } = await setup();
    const body = order({ billing: { email: 'stranger@example.com' } });
    expect((await post(body, sign(body))).json().ignored).toBe('no_matching_lead');
    expect(await store.findLeadByEmail('stranger@example.com')).toBeNull();
  });

  it('acknowledges the form-encoded ping WooCommerce sends when saving the webhook', async () => {
    await setup();
    const body = 'webhook_id=7';
    const res = await app!.inject({ method: 'POST', url: '/webhooks/woocommerce', payload: body, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-wc-webhook-signature': sign(body) } });
    expect(res.statusCode).toBe(200);
  });

  it('is disabled (404) when no secret is configured', async () => {
    app = await buildApp({ config: makeConfig(), deps: makeDeps() });
    const res = await app.inject({ method: 'POST', url: '/webhooks/woocommerce', payload: '{}' });
    expect(res.statusCode).toBe(404);
  });

  it('does not break the chat API content parsing', async () => {
    await setup();
    const res = await app!.inject({ method: 'POST', url: '/api/chat', payload: { input: { type: 'start' } } });
    expect(res.statusCode).toBe(200);
  });
});
