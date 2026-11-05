import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AdminKind } from '../store';
import { buildTranscriptDocx } from '../transcript-docx';
import { parseRange } from '../transcript-range';
import type { Deps } from '../workflow/deps';

/**
 * Read-only admin API for the Primewise team (Phase 6). Bearer token auth.
 *   GET /admin/stats
 *   GET /admin/{leads|tickets|meetings|event-interests}?limit=100          JSON
 *   GET /admin/{...}.csv?limit=1000                                        CSV (Excel-safe)
 *   GET /admin/transcripts.docx?from=YYYY-MM-DD&to=YYYY-MM-DD              every chat as a Word file (IST dates)
 *   GET /admin/transcripts?from=...&to=...                                 same data as JSON
 * It exposes personal data: keep ADMIN_TOKEN secret, serve over HTTPS only, and rotate when staff leave.
 */

const KINDS: Record<string, AdminKind> = {
  leads: 'leads',
  tickets: 'tickets',
  meetings: 'meetings',
  'event-interests': 'event_interests',
};

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Quote a cell, and neutralise spreadsheet formulas (=, +, -, @) so opened CSVs can't run code. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [cols.map(csvCell).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}

export async function adminRoutes(app: FastifyInstance, opts: { token: string; deps: Deps }): Promise<void> {
  const { token, deps } = opts;

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/admin')) return;
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    if (!m?.[1] || !safeEqual(m[1], token)) {
      return reply.code(401).header('www-authenticate', 'Bearer').send({ error: 'unauthorized' });
    }
  });

  app.get('/admin/stats', async () => deps.store.adminStats());

  const rangeQuery = z.object({ from: z.string().optional(), to: z.string().optional() });
  const transcripts = async (query: unknown) => {
    const q = rangeQuery.safeParse(query);
    const range = q.success ? parseRange(q.data, deps.now()) : null;
    if (!range) return null;
    return { range, list: await deps.store.listTranscripts(range) };
  };

  app.get('/admin/transcripts.docx', async (req, reply) => {
    const r = await transcripts(req.query);
    if (!r) return reply.code(400).send({ error: 'invalid_range', hint: 'from and to are dates like 2026-11-01; at most 92 days' });
    const buf = await buildTranscriptDocx(r.list, { rangeLabel: r.range.label, goalLabel: (k) => deps.content.offerings[k]?.label });
    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      .header('content-disposition', `attachment; filename="riya-chats-${r.range.fromDay}_to_${r.range.toDay}.docx"`)
      .send(buf);
  });

  app.get('/admin/transcripts', async (req, reply) => {
    const r = await transcripts(req.query);
    if (!r) return reply.code(400).send({ error: 'invalid_range' });
    return { count: r.list.length, from: r.range.fromDay, to: r.range.toDay, conversations: r.list };
  });

  app.get('/admin/:resource', async (req, reply) => {
    const { resource } = req.params as { resource: string };
    const csv = resource.endsWith('.csv');
    const kind = KINDS[csv ? resource.slice(0, -4) : resource];
    if (!kind) return reply.code(404).send({ error: 'not_found' });
    const q = z.object({ limit: z.coerce.number().int().min(1).max(5000).default(csv ? 1000 : 100) }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid_request' });
    const rows = await deps.store.adminList(kind, q.data.limit);
    if (!csv) return { count: rows.length, rows };
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${kind}.csv"`)
      .send(toCsv(rows));
  });
}
