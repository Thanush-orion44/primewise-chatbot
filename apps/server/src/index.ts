import { buildApp } from './app';
import { loadConfig } from './config';
import { loadContent } from './content';
import { MemoryStore } from './store';
import { StaticEventProvider } from './workflow/events-provider';
import { NullFaq, type Deps } from './workflow/deps';
import { RuleIntentClassifier } from './workflow/intent';

const config = loadConfig();
const content = loadContent(config.KNOWLEDGE_DIR);

const deps: Deps = {
  content,
  intent: new RuleIntentClassifier(),
  faq: new NullFaq(),
  events: new StaticEventProvider(content.events),
  store: new MemoryStore(),
  now: () => new Date(),
};

const app = await buildApp({ config, deps });
await app.listen({ port: config.PORT, host: config.HOST });
