import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, type Config } from '../src/config';
import { loadContent } from '../src/content';
import type { Notifier, NotifyEvent } from '../src/notifier';
import { MemoryStore } from '../src/store';
import { NullFaq, type Deps } from '../src/workflow/deps';
import { StaticEventProvider } from '../src/workflow/events-provider';
import { RuleIntentClassifier } from '../src/workflow/intent';
import { newConversation, step } from '../src/workflow/engine';
import type { Conversation, Reply, UserInput } from '../src/types';

const here = path.dirname(fileURLToPath(import.meta.url));
export const KNOWLEDGE_DIR = path.resolve(here, '../../../knowledge');

/** Fixed "today" so event filtering is deterministic: 2026-10-10 IST. */
export const NOW = new Date('2026-10-10T06:00:00Z');

export class RecordingNotifier implements Notifier {
  events: NotifyEvent[] = [];
  async notify(e: NotifyEvent): Promise<void> {
    this.events.push(e);
  }
}

export function makeDeps(overrides: Partial<Deps> = {}): Deps {
  const content = loadContent(KNOWLEDGE_DIR);
  return {
    notifier: new RecordingNotifier(),
    content,
    intent: new RuleIntentClassifier(),
    faq: new NullFaq(),
    events: new StaticEventProvider(content.events),
    store: new MemoryStore(),
    now: () => NOW,
    ...overrides,
  };
}

export function makeConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ NODE_ENV: 'test', KNOWLEDGE_DIR, ...env } as NodeJS.ProcessEnv);
}

/** Tiny driver: feeds inputs through the engine and keeps the conversation. */
export function driver(deps: Deps = makeDeps()) {
  let conv: Conversation = newConversation('00000000-0000-4000-8000-000000000001', NOW);
  return {
    deps,
    get conv() {
      return conv;
    },
    async send(input: UserInput): Promise<Reply> {
      const r = await step(conv, input, deps);
      conv = r.conv;
      return r.reply;
    },
  };
}

export const act = (id: string): UserInput => ({ type: 'action', id });
export const say = (text: string): UserInput => ({ type: 'text', text });
export const ids = (r: Reply): string[] => (r.buttons ?? []).map((b) => b.id);
