import type { Content } from '../content';
import type { Notifier } from '../notifier';
import type { Store } from '../store';
import type { ChatEvent } from '../types';
import type { IntentClassifier } from './intent';

export interface FaqAnswer {
  answer: string;
  sourceUrl?: string;
  /** verified = written FAQ text; ai = generated from the knowledge base; closest = nearest verified topic. Default verified. */
  kind?: 'verified' | 'ai' | 'closest';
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
  notifier: Notifier;
  now: () => Date;
  /** helpful (default in production) answers more questions; strict only answers from verified text. */
  answerMode?: 'strict' | 'helpful';
  /** Logs an unexpected failure (never include personal details). */
  logError?: (e: unknown) => void;
}

export class NullFaq implements FaqService {
  async answer(): Promise<FaqAnswer | null> {
    return null;
  }
}
