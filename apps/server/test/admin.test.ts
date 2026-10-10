import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { csvCell, toCsv } from '../src/routes/admin';
import { MemoryStore } from '../src/store';
import { makeConfig, makeDeps, NOW } from './helpers';

const TOKEN = 'a-long-admin-token-0123456789';
let app: FastifyInstance | undefined;
afterEach(async () => app?.close());

async function setup() {
  const store = new MemoryStore(() => NOW);
  await store.upsertLead({ email: 'a@b.co', name: '=HYPERLINK("http://evil")', source: 'meeting', status: 'captured', conversationId: 'c' });
  await store.upsertLead({ email: 'c@d.co', name: 'Cee, "Dee"', source: 'membership', status: 'converted', conversationId: 'c2' });
  app = await buildApp({ config: makeConfig({ ADMIN_TOKEN: TOKEN }), deps: makeDeps({ store }) });
  return app;
}
const get = (a: FastifyInstance, url: string, token: string | null = TOKEN) =>
  a.inject({ method: 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {} });

describe('phase 6: admin API', () => {
  it('requires the bearer token', async () => {
    const a = await setup();
    expect((await get(a, '/admin/leads', null)).statusCode).toBe(401);
    expect((await get(a, '/admin/leads', 'wrong-token-wrong-token-wrong')).statusCode).toBe(401);
    expect((await get(a, '/admin/stats', 'x')).statusCode).toBe(401);
  });

  it('lists leads and stats', async () => {
    const a = await setup();
    const leads = (await get(a, '/admin/leads')).json();
    expect(leads.count).toBe(2);
    expect((await get(a, '/admin/stats')).json()).toMatchObject({ leads: 2, leadsByStatus: { captured: 1, converted: 1 } });
    expect((await get(a, '/admin/leads?limit=1')).json().count).toBe(1);
    expect((await get(a, '/admin/leads?limit=0')).statusCode).toBe(400);
    expect((await get(a, '/admin/nope')).statusCode).toBe(404);
  });

  it('exports CSV with formula injection neutralised', async () => {
    const a = await setup();
    const res = await get(a, '/admin/leads.csv');
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.body).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(res.body).toContain('"Cee, ""Dee"""');
  });

  it('is disabled without a token and does not guard the public chat API', async () => {
    app = await buildApp({ config: makeConfig(), deps: makeDeps() });
    expect((await app.inject({ method: 'GET', url: '/admin/leads' })).statusCode).toBe(404);
    const b = await setup();
    expect((await b.inject({ method: 'POST', url: '/api/chat', payload: { input: { type: 'start' } } })).statusCode).toBe(200);
  });

  it('csv helpers', () => {
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell(null)).toBe('""');
    expect(toCsv([{ a: 1 }, { b: 'x' }])).toBe('"a","b"\r\n"1",""\r\n"","x"\r\n');
  });
});
