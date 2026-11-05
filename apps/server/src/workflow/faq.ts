import type { Content, FaqEntry } from '../content';
import type { FaqAnswer, FaqService } from './deps';

/**
 * Grounded question answering.
 *
 * 1. `buildFaqIndex` turns verified knowledge into entries (prices are generated from plans.json,
 *    so they can never drift from the source of truth).
 * 2. `KeywordFaq` retrieves the best entry deterministically. No AI, no invented answers.
 * 3. In helpful mode a question with no exact answer gets the closest verified topic, clearly labelled.
 */

const STOP = new Set(
  'a an and are as at be but by can do does for from how i if in is it its me my of on or our so that the their there this to us was we what when where which who why will with you your about into than then they them these those would could should have has had get got just please tell want need like any some'.split(
    ' ',
  ),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9₹\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(stem);
}

/** Very light stemmer: enough to match plural/-ing/-ed variants. */
function stem(t: string): string {
  if (t.length > 4 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

const inr = new Intl.NumberFormat('en-IN');

/** Verified FAQ entries plus entries generated from structured data. */
export function buildFaqIndex(content: Content): FaqEntry[] {
  const generated: FaqEntry[] = content.plans.map((p) => ({
    id: `plan-${p.id}`,
    question: `How much does the ${p.name} plan cost and what does it include?`,
    answer:
      `${p.name} (${p.priceLabel}): ${p.tagline}. ` +
      `It includes: ${p.highlights.join('; ')}.` +
      (p.applicationRequired ? ' Entry is by approval after a profile check.' : ''),
    keywords: [p.name, 'price', 'cost', 'fee', 'fees', 'pricing', 'how much', 'rupees', 'inr', 'pay', 'plan'],
    source: p.source,
  }));
  generated.push({
    id: 'pricing-overview',
    question: 'What are the membership prices?',
    answer:
      'Current plans: ' +
      content.plans.map((p) => `${p.name} is ${p.priceLabel}`).join('; ') +
      '. Always check the membership page for the latest details.',
    keywords: ['price', 'prices', 'pricing', 'cost', 'fee', 'fees', 'how much', 'rupees', 'inr', 'cheapest', 'affordable'],
    source: content.links['membership'] ?? 'https://thepfclub.com/membership/',
  });
  const c = content.contact;
  generated.push({
    id: 'contact',
    question: 'How can I contact the Primewise team?',
    answer:
      `You can email ${c.email} or call ${c.phone} (${c.hours}).` +
      (c.whatsapp.length ? ` WhatsApp: ${c.whatsapp.join(' or ')}.` : '') +
      ` Offices: ${c.offices}.`,
    keywords: ['contact', 'email', 'phone', 'call', 'reach', 'whatsapp', 'number', 'address', 'support'],
    source: content.links['contact'] ?? 'https://thepfclub.com/contact/',
  });
  return [...content.faq, ...generated];
}

interface Doc {
  entry: FaqEntry;
  /** Tokens of the entry's question, used to break score ties toward the most specific entry. */
  qTokens: Set<string>;
  /** token -> weight (question and keywords count double). */
  weights: Map<string, number>;
}

export interface Match {
  entry: FaqEntry;
  /** Share of the query's information (IDF-weighted) found in the entry, 0..1. */
  score: number;
}

export class KeywordFaq implements FaqService {
  private readonly docs: Doc[];
  private readonly idf = new Map<string, number>();

  constructor(
    entries: FaqEntry[],
    private readonly helpful = false,
  ) {
    this.docs = entries.map((entry) => {
      const weights = new Map<string, number>();
      const add = (text: string, w: number) => {
        for (const t of tokenize(text)) weights.set(t, Math.max(weights.get(t) ?? 0, w));
      };
      add(entry.answer, 1);
      add(entry.question, 2);
      add(entry.keywords.join(' '), 2);
      return { entry, weights, qTokens: new Set(tokenize(entry.question)) };
    });
    const df = new Map<string, number>();
    for (const d of this.docs) for (const t of d.weights.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    const n = this.docs.length;
    for (const [t, c] of df) this.idf.set(t, Math.log(1 + n / c));
  }

  /** Top matches, best first. Unknown query terms carry the max IDF so they count against the score. */
  search(question: string, limit = 3): Match[] {
    const q = [...new Set(tokenize(question))];
    if (q.length === 0) return [];
    const maxIdf = Math.log(1 + this.docs.length);
    const total = q.reduce((s, t) => s + (this.idf.get(t) ?? maxIdf), 0);
    return this.docs
      .map((d) => {
        let got = 0;
        for (const t of q) {
          const w = d.weights.get(t);
          if (w) got += (this.idf.get(t) ?? 0) * (w === 2 ? 1 : 0.7);
        }
        const inQuestion = q.filter((t) => d.qTokens.has(t)).length / Math.max(d.qTokens.size, 1);
        return { entry: d.entry, score: got / total, inQuestion };
      })
      .filter((m) => m.score > 0)
      .sort((a, b) => {
        const ds = Math.round(b.score * 1000) - Math.round(a.score * 1000);
        return ds !== 0 ? ds : b.inQuestion - a.inQuestion;
      })
      .slice(0, limit)
      .map(({ entry, score }) => ({ entry, score }));
  }

  all(): FaqEntry[] {
    return this.docs.map((d) => d.entry);
  }

  byId(id: string): FaqEntry | undefined {
    return this.docs.find((d) => d.entry.id === id)?.entry;
  }

  async answer(question: string): Promise<FaqAnswer | null> {
    const [best] = this.search(question, 1);
    if (!best) return null;
    if (best.score >= DIRECT_THRESHOLD) return { answer: best.entry.answer, sourceUrl: best.entry.source, kind: 'verified' };
    return this.helpful ? closest(best) : null;
  }
}

/** Nearest verified topic, labelled as such, for questions with no exact answer. */
function closest(best: Match | undefined): FaqAnswer | null {
  if (!best || best.score < CONTEXT_THRESHOLD) return null;
  return {
    answer: `I don't have an exact answer to that, but here is the closest information I have:\n\n${best.entry.answer}`,
    sourceUrl: best.entry.source,
    kind: 'closest',
  };
}

/** Minimum score to answer straight from the FAQ. */
export const DIRECT_THRESHOLD = 0.5;
/** Minimum score for a topic to be offered as the "closest information". */
export const CONTEXT_THRESHOLD = 0.2;
