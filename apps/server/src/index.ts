import { buildApp } from './app';
import { loadConfig } from './config';
import { loadContent } from './content';
import { CompositeNotifier, LogNotifier, WebhookNotifier } from './notifier';
import { FileStore, MemoryStore, type Store } from './store';
import { SupabaseStore } from './supabase-store';
import { StaticEventProvider } from './workflow/events-provider';
import type { Deps } from './workflow/deps';
import { AnthropicClient, buildFaqIndex, KeywordFaq, LlmFaq } from './workflow/faq';
import { RuleIntentClassifier } from './workflow/intent';

const config = loadConfig();
const content = loadContent(config.KNOWLEDGE_DIR);

const retrieval = new KeywordFaq(buildFaqIndex(content), config.FAQ_MODE === 'helpful');
// With an API key, fuzzy questions are answered by the LLM from retrieved passages only.
// Without one, the bot answers from the verified FAQ and hands off the rest.
const faq = config.ANTHROPIC_API_KEY
  ? new LlmFaq(retrieval, new AnthropicClient(config.ANTHROPIC_API_KEY, config.ANTHROPIC_MODEL), (e) =>
      console.error('LLM FAQ failed, falling back to verified FAQ only:', e),
      config.FAQ_MODE === 'helpful',
    )
  : retrieval;

const storeKind = config.STORE ?? (config.SUPABASE_URL && config.SUPABASE_SERVICE_KEY ? 'supabase' : 'file');
if (storeKind === 'supabase' && !(config.SUPABASE_URL && config.SUPABASE_SERVICE_KEY)) {
  throw new Error('STORE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_KEY');
}
if (config.NODE_ENV === 'production' && storeKind !== 'supabase') {
  console.warn(`WARNING: production is using the "${storeKind}" store. Leads will not survive redeploys; configure Supabase.`);
}
const store: Store =
  storeKind === 'supabase'
    ? new SupabaseStore(config.SUPABASE_URL!, config.SUPABASE_SERVICE_KEY!)
    : storeKind === 'file'
      ? new FileStore(config.DATA_FILE)
      : new MemoryStore();

const logError = (e: unknown) => console.error('[error]', e instanceof Error ? e.message : 'unknown error');
const notifier = new CompositeNotifier(
  [new LogNotifier(), ...(config.NOTIFY_WEBHOOK_URL ? [new WebhookNotifier(config.NOTIFY_WEBHOOK_URL, config.NOTIFY_WEBHOOK_SECRET)] : [])],
  logError,
);

const deps: Deps = {
  content,
  intent: new RuleIntentClassifier(),
  faq,
  events: new StaticEventProvider(content.events),
  store,
  notifier,
  now: () => new Date(),
  answerMode: config.FAQ_MODE,
  logError,
};

const app = await buildApp({ config, deps });
await app.listen({ port: config.PORT, host: config.HOST });
