import { buildApp } from './app';
import { loadConfig } from './config';
import { loadContent } from './content';
import { MemoryStore } from './store';
import { StaticEventProvider } from './workflow/events-provider';
import type { Deps } from './workflow/deps';
import { AnthropicClient, buildFaqIndex, KeywordFaq, LlmFaq } from './workflow/faq';
import { RuleIntentClassifier } from './workflow/intent';

const config = loadConfig();
const content = loadContent(config.KNOWLEDGE_DIR);

const retrieval = new KeywordFaq(buildFaqIndex(content));
// With an API key, fuzzy questions are answered by the LLM from retrieved passages only.
// Without one, the bot answers from the verified FAQ and hands off the rest.
const faq = config.ANTHROPIC_API_KEY
  ? new LlmFaq(retrieval, new AnthropicClient(config.ANTHROPIC_API_KEY, config.ANTHROPIC_MODEL), (e) =>
      console.error('LLM FAQ failed, falling back to verified FAQ only:', e),
    )
  : retrieval;

const deps: Deps = {
  content,
  intent: new RuleIntentClassifier(),
  faq,
  events: new StaticEventProvider(content.events),
  store: new MemoryStore(),
  now: () => new Date(),
};

const app = await buildApp({ config, deps });
await app.listen({ port: config.PORT, host: config.HOST });
