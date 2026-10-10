import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { makeConfig, makeDeps } from './helpers';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const post = (a: FastifyInstance, payload: unknown, headers: Record<string, string> = {}) =>
  a.inject({ method: 'POST', url: '/api/chat', payload: payload as object, headers });

describe('POST /api/chat', () => {
  it('starts a conversation and keeps state across calls', async () => {
    app = await buildApp({ config: makeConfig(), deps: makeDeps() });
    const first = (await post(app, { input: { type: 'start' } })).json();
    expect(first.state).toBe('WELCOME');
    expect(first.conversationId).toMatch(/^[0-9a-f-]{36}$/);

    const second = (
      await post(app, {
        conversationId: first.conversationId,
        input: { type: 'action', id: 'role:founder' },
      })
    ).json();
    expect(second.state).toBe('IDENTIFY_GOAL');
    expect(second.restarted).toBe(false);
  });

  it('restarts gracefully when the session is unknown or expired', async () => {
    app = await buildApp({ config: makeConfig(), deps: makeDeps() });
    const res = (
      await post(app, {
        conversationId: '11111111-1111-4111-8111-111111111111',
        input: { type: 'action', id: 'role:founder' },
      })
    ).json();
    expect(res.state).toBe('WELCOME');
    expect(res.restarted).toBe(true);
  });

  it.each([
    [{}],
    [{ input: { type: 'nope' } }],
    [{ input: { type: 'text', text: '' } }],
    [{ input: { type: 'text', text: 'x'.repeat(1001) } }],
    [{ conversationId: 'not-a-uuid', input: { type: 'start' } }],
    [{ input: { type: 'action', id: '<script>' } }],
  ])('rejects invalid payload %#', async (payload) => {
    app = await buildApp({ config: makeConfig(), deps: makeDeps() });
    expect((await post(app, payload)).statusCode).toBe(400);
  });

  it('only allows configured origins', async () => {
    app = await buildApp({
      config: makeConfig({ ALLOWED_ORIGINS: 'https://thepfclub.com' }),
      deps: makeDeps(),
    });
    const ok = await post(app, { input: { type: 'start' } }, { origin: 'https://thepfclub.com' });
    expect(ok.headers['access-control-allow-origin']).toBe('https://thepfclub.com');
    const bad = await post(app, { input: { type: 'start' } }, { origin: 'https://evil.example' });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate limits per client', async () => {
    app = await buildApp({ config: makeConfig({ RATE_LIMIT_PER_MIN: '3' }), deps: makeDeps() });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await post(app, { input: { type: 'start' } })).statusCode);
    expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
    expect(codes[4]).toBe(429);
  });

  it('exposes /health', async () => {
    app = await buildApp({ config: makeConfig(), deps: makeDeps() });
    expect((await app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ ok: true });
  });
});
