import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';
import { describeAction, describeForm } from './transcripts';
import { newConversation, step } from './workflow/engine';
import type { Reply } from './types';
import { adminRoutes } from './routes/admin';
import { wooRoutes } from './routes/woocommerce';
import type { Deps } from './workflow/deps';
import type { UserInput } from './types';

const MAX_FORM_FIELDS = 20;

export const inputSchema: z.ZodType<UserInput> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('action'), id: z.string().min(1).max(120).regex(/^[\w:.\- ]+$/) }),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(1000) }),
  z.object({
    type: z.literal('form'),
    formId: z.string().min(1).max(60),
    values: z
      .record(z.string().max(60), z.union([z.string().max(2000), z.boolean()]))
      .refine((v) => Object.keys(v).length <= MAX_FORM_FIELDS, 'too many fields'),
  }),
]);

const bodySchema = z.object({
  conversationId: z.string().uuid().optional(),
  input: inputSchema,
});

export interface AppOptions {
  config: Config;
  deps: Deps;
}

export async function buildApp({ config, deps }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: config.LOG_LEVEL },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 16 * 1024,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      // Non-browser callers (curl, health checks) send no Origin header.
      if (!origin || config.allowedOrigins.includes(origin)) return cb(null, true);
      cb(new Error('Origin not allowed'), false);
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    maxAge: 600,
  });
  await app.register(rateLimit, { max: config.RATE_LIMIT_PER_MIN, timeWindow: '1 minute' });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'no-store');
  });

  app.get('/health', async () => ({ ok: true }));

  // One in-flight request per conversation, so a double-click cannot race the state machine.
  const locks = new Map<string, Promise<unknown>>();
  const serialize = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(id, next);
    try {
      return await next;
    } finally {
      if (locks.get(id) === next) locks.delete(id);
    }
  };

  app.post('/api/chat', async (req, reply) => {
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_request' });
    const { conversationId, input } = parsed.data;

    // Opening the chat always begins a new conversation, so every visit has its own log, even when the
    // browser tab kept the previous conversation id.
    const id = input.type === 'start' ? randomUUID() : (conversationId ?? randomUUID());
    return serialize(id, async () => {
      const existing = input.type !== 'start' && conversationId ? await deps.store.getConversation(id) : null;
      const fresh = !existing;
      const conv = existing ?? newConversation(id, deps.now());
      // An unknown/expired session always restarts at the welcome screen.
      const effective: UserInput = fresh ? { type: 'start' } : input;
      const result = await step(conv, effective, deps);
      try {
        await deps.store.saveConversation(result.conv);
      } catch (e) {
        app.log.error(e);
        return reply.code(503).send({ error: 'unavailable' });
      }
      await recordTurn(deps, id, effective, result.reply);
      return {
        conversationId: id,
        state: result.conv.state,
        reply: result.reply,
        restarted: fresh && input.type !== 'start',
      };
    });
  });

  if (config.WOO_WEBHOOK_SECRET) {
    await app.register(wooRoutes, { secret: config.WOO_WEBHOOK_SECRET, deps });
  }

  if (config.ADMIN_TOKEN) {
    await app.register(adminRoutes, { token: config.ADMIN_TOKEN, deps });
  }

  return app;
}

/** Transcript logging is best-effort and always PII-redacted; it never blocks or fails a reply. */
async function recordTurn(deps: Deps, conversationId: string, input: UserInput, reply: Reply): Promise<void> {
  const at = deps.now().toISOString();
  const userText =
    input.type === 'text'
      ? input.text
      : input.type === 'action'
        ? await describeAction(input.id, deps).catch(() => `Pressed: ${input.id}`)
        : input.type === 'form'
          ? describeForm(input.formId, input.values)
          : 'Opened the chat';
  try {
    await deps.store.appendMessage({ conversationId, role: 'user', text: userText, at });
    if (reply.text) await deps.store.appendMessage({ conversationId, role: 'bot', text: reply.text, at });
  } catch (e) {
    deps.logError?.(e);
  }
}
