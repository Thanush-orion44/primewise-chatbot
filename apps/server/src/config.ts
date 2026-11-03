import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8787),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.string().default('info'),
  /** Comma-separated list of origins allowed to call the API (the WordPress site). */
  ALLOWED_ORIGINS: z.string().default('http://localhost:8080,http://localhost:8787'),
  /** Set true when running behind a reverse proxy / load balancer so client IPs are correct. */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().default(40),
  /** Optional. Enables LLM-written answers grounded in retrieved FAQ passages. */
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-haiku-5-5'),
  /** helpful: always try to answer (AI from the whole knowledge base, else closest topic). strict: verified FAQ text only. */
  FAQ_MODE: z.enum(['helpful', 'strict']).default('helpful'),
  /** memory | file | supabase. Default: supabase when credentials are set, otherwise file (dev only). */
  STORE: z.enum(['memory', 'file', 'supabase']).optional(),
  DATA_FILE: z.string().default('.data/store.json'),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_KEY: z.string().optional(),
  /** Optional: POST lead / meeting / ticket events here (Slack workflow, Zapier, Make, n8n, CRM intake). */
  NOTIFY_WEBHOOK_URL: z.string().url().optional(),
  NOTIFY_WEBHOOK_SECRET: z.string().optional(),
  /** Shared secret set on the WooCommerce webhook. Enables POST /webhooks/woocommerce. */
  WOO_WEBHOOK_SECRET: z.string().min(16).optional(),
  /** 24+ chars. Enables the read-only /admin API (leads, tickets, CSV export). */
  ADMIN_TOKEN: z.string().min(24).optional(),
  KNOWLEDGE_DIR: z.string().default(path.resolve(here, '../../../knowledge')),
});

export type Config = z.infer<typeof schema> & { allowedOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse(env);
  return {
    ...parsed,
    allowedOrigins: parsed.ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}
