import { buildApp } from './app';
import { loadConfig } from './config';
import { loadContent } from './content';
import { CompositeNotifier, LogNotifier, WebhookNotifier } from './notifier';
import { createStore } from './store-factory';
import { StaticEventProvider } from './workflow/events-provider';
import type { Deps } from './workflow/deps';
import { buildFaqIndex, KeywordFaq } from './workflow/faq';
import { RuleIntentClassifier } from './workflow/intent';

const config = loadConfig();
const content = loadContent(config.KNOWLEDGE_DIR);

// Answers come only from the verified knowledge base. In helpful mode a question with no exact answer
// gets the closest verified topic instead of a dead end.
const faq = new KeywordFaq(buildFaqIndex(content), config.FAQ_MODE === 'helpful');

const store = createStore(config);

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
