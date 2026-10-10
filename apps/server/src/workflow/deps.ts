import type { Content } from '../content';
import type { Store } from '../store';
import type { ChatEvent } from '../types';
import type { IntentClassifier } from './intent';

export interface FaqAnswer {
  answer: string;
  sourceUrl?: string;
}

/** Answers free-text questions from verified knowledge. Returns null when nothing verified matches. */
export interface FaqService {
  answer(question: string): Promise<FaqAnswer | null>;
}

export interface EventProvider {
  listUpcoming(now: Date, limit?: number): Promise<ChatEvent[]>;
  get(id: string, now: Date): Promise<ChatEvent | null>;
}

export interface Deps {
  content: Content;
  intent: IntentClassifier;
  faq: FaqService;
  events: EventProvider;
  store: Store;
  now: () => Date;
}

export class NullFaq implements FaqService {
  async answer(): Promise<FaqAnswer | null> {
    return null;
  }
}
