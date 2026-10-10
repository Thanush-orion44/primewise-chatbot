import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../workflow/deps';

/**
 * Payment verification (Phase 4).
 *
 * In WooCommerce > Settings > Advanced > Webhooks, create a webhook:
 *   Topic: Order updated   Delivery URL: https://<api-host>/webhooks/woocommerce   Secret: WOO_WEBHOOK_SECRET
 * WooCommerce signs every delivery: header X-WC-Webhook-Signature = base64(HMAC-SHA256(rawBody, secret)).
 *
 * We only ever update a lead that already exists (someone who gave us their email through the chat),
 * matched by billing email. Buyers who never used the chatbot are ignored: we don't copy
 * WooCommerce's customer data into the chatbot database.
 */

const PAID_STATUSES = new Set(['processing', 'completed']);

const orderSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
  billing: z.object({ email: z.string().email() }).passthrough(),
  line_items: z.array(z.object({ name: z.string() }).passthrough()).optional().default([]),
});

export function verifySignature(rawBody: Buffer, secret: string, header: string | undefined): boolean {
  if (!header) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  let given: Buffer;
  try {
    given = Buffer.from(header, 'base64');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function wooRoutes(app: FastifyInstance, opts: { secret: string; deps: Deps }): Promise<void> {
  const { secret, deps } = opts;

  // Signature is computed over the exact bytes sent, so keep the raw body for every content type.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 256 * 1024 }, (_req, body, done) => done(null, body));

  app.post('/webhooks/woocommerce', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const raw = req.body as Buffer;
    if (!Buffer.isBuffer(raw) || !verifySignature(raw, secret, req.headers['x-wc-webhook-signature'] as string | undefined)) {
      return reply.code(401).send({ error: 'bad_signature' });
    }

    // WooCommerce sends a form-encoded "webhook_id=N" ping when the webhook is saved. Acknowledge it.
    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      return { ok: true, ignored: 'not_json' };
    }
    const parsed = orderSchema.safeParse(json);
    if (!parsed.success) return { ok: true, ignored: 'not_an_order' };
    const order = parsed.data;
    if (!PAID_STATUSES.has(order.status)) return { ok: true, ignored: 'not_paid' };

    const lead = await deps.store.findLeadByEmail(order.billing.email);
    if (!lead) return { ok: true, ignored: 'no_matching_lead' };
    if (lead.status === 'converted') return { ok: true, ignored: 'already_converted' };

    await deps.store.setLeadStatus(lead.email, 'converted');
    try {
      await deps.notifier.notify({
        type: 'payment_confirmed',
        email: lead.email,
        plan: order.line_items[0]?.name,
        orderId: order.id,
      });
    } catch (e) {
      deps.logError?.(e);
    }
    return { ok: true, converted: true };
  });
}
