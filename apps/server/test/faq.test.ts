import { describe, expect, it, vi } from 'vitest';
import { loadContent } from '../src/content';
import { AnthropicClient, buildFaqIndex, guardAnswer, KeywordFaq, LlmFaq, tokenize } from '../src/workflow/faq';
import { act, driver, ids, KNOWLEDGE_DIR, makeDeps, say } from './helpers';

const content = loadContent(KNOWLEDGE_DIR);
const faq = new KeywordFaq(buildFaqIndex(content));
const top = (q: string) => faq.search(q, 1)[0];

describe('retrieval quality', () => {
  // Question -> id of the entry that must win.
  const cases: [string, string][] = [
    ['What is Primewise Founders Club?', 'what-is-pfc'],
    ['is primewise an investment platform', 'investment-platform'],
    ['do you offer mentorship', 'mentorship'],
    ['what is pitch practice', 'pitch-practice'],
    ['what is chapter connect', 'chapter-connect'],
    ['are there any free events', 'plan-explorer'],
    ['is there a free pass', 'free'],
    ['how much does builder cost', 'plan-builder'],
    ['trailblazer price', 'plan-trailblazer'],
    ['what are your prices', 'pricing-overview'],
    ['how can I contact you', 'contact'],
    ['where are your offices', 'locations'],
    ['do you have a job portal', 'jobs'],
    ['can I upgrade my membership later', 'change-plan'],
    ['is it suitable for early stage founders', 'early-stage'],
    ['will you connect me with investors', 'investors'],
  ];
  it.each(cases)('"%s" -> %s', (q, id) => {
    const m = top(q);
    expect(m?.entry.id).toBe(id);
    expect(m!.score).toBeGreaterThanOrEqual(0.5);
  });

  it.each([
    'what is the weather in delhi',
    'who won the cricket world cup',
    'write me a poem about startups',
    'do you offer a refund if I cancel',
    'asdf qwerty',
  ])('does not answer unrelated question "%s" directly', async (q) => {
    expect(await faq.answer(q)).toBeNull();
  });

  it('tokenizer drops stop words and stems plurals', () => {
    expect(tokenize('How much do the plans cost?')).toEqual(['much', 'plan', 'cost']);
  });
});

describe('prices come only from plans.json', () => {
  it('generated plan answers contain the exact plan price labels', () => {
    for (const p of content.plans) {
      const entry = buildFaqIndex(content).find((e) => e.id === `plan-${p.id}`);
      expect(entry?.answer).toContain(p.priceLabel);
    }
  });
  it('static FAQ never hard-codes a price', () => {
    for (const e of content.faq) expect(e.answer).not.toMatch(/₹|\bRs\.?\s?\d|\bINR\b/i);
  });
});

describe('guardAnswer', () => {
  const ctx = 'Builder is ₹19,999 / year. Trailblazer is ₹49,000 / year.';
  it('accepts verified amounts in any format', () => {
    expect(guardAnswer('Builder costs ₹19,999 a year.', ctx)).toBe(true);
    expect(guardAnswer('Builder costs Rs. 19999.', ctx)).toBe(true);
  });
  it('rejects invented amounts and links', () => {
    expect(guardAnswer('Builder costs ₹9,999.', ctx)).toBe(false);
    expect(guardAnswer('Pay at https://evil.example', ctx)).toBe(false);
    expect(guardAnswer('Visit www.evil.example', ctx)).toBe(false);
  });
});

describe('LlmFaq', () => {
  const retrieval = new KeywordFaq(buildFaqIndex(content));
  // Weakly-related question: shares a few terms with several entries but no direct match.
  const fuzzy = 'what do mentors teach'; // scores between the context and direct thresholds

  it('skips the LLM when verified FAQ already answers strongly', async () => {
    const llm = { complete: vi.fn() };
    const out = await new LlmFaq(retrieval, llm).answer('what is chapter connect');
    expect(llm.complete).not.toHaveBeenCalled();
    expect(out?.answer).toMatch(/smaller group/);
  });

  it('the fuzzy question really is below the direct threshold', () => {
    const s = retrieval.search(fuzzy, 1)[0]!.score;
    expect(s).toBeGreaterThan(0.2);
    expect(s).toBeLessThan(0.5);
  });

  it('uses the LLM answer for fuzzy questions when it passes the guard', async () => {
    const llm = { complete: vi.fn().mockResolvedValue('Founders meet mentors in group sessions.') };
    const out = await new LlmFaq(retrieval, llm).answer(fuzzy);
    expect(llm.complete).toHaveBeenCalledOnce();
    expect(out?.answer).toBe('Founders meet mentors in group sessions.');
  });

  it('drops hallucinated prices and NOT_FOUND', async () => {
    const bad = new LlmFaq(retrieval, { complete: async () => 'Mentor sessions cost ₹4,999 right now.' });
    const nf = new LlmFaq(retrieval, { complete: async () => 'NOT_FOUND' });
    expect(await bad.answer(fuzzy)).toBeNull();
    expect(await nf.answer(fuzzy)).toBeNull();
  });

  it('degrades to null when the LLM errors, and reports it', async () => {
    const onError = vi.fn();
    const llm = new LlmFaq(retrieval, { complete: async () => { throw new Error('boom'); } }, onError);
    expect(await llm.answer(fuzzy)).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('sends the question as untrusted input and the context separately', async () => {
    const complete = vi.fn().mockResolvedValue('NOT_FOUND');
    await new LlmFaq(retrieval, { complete }).answer('what do mentors teach');
    const arg = complete.mock.calls[0]![0];
    expect(arg.system).toMatch(/untrusted/);
    expect(arg.user).toContain('<question>');
    expect(arg.user).toContain('<context>');
  });
});

describe('AnthropicClient', () => {
  it('posts to the Messages API and joins text blocks', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ content: [{ type: 'text', text: 'hi ' }, { type: 'text', text: 'there' }] }), { status: 200 }),
    );
    const out = await new AnthropicClient('k', 'claude-haiku-5-5', fetchImpl as unknown as typeof fetch).complete({ system: 's', user: 'u' });
    expect(out).toBe('hi there');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect((init as RequestInit).headers).toMatchObject({ 'x-api-key': 'k', 'anthropic-version': '2023-06-01' });
  });
  it('throws on HTTP errors', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('no', { status: 500 }));
    await expect(new AnthropicClient('k', 'm', fetchImpl as unknown as typeof fetch).complete({ system: '', user: '' })).rejects.toThrow('LLM HTTP 500');
  });
});

describe('FAQ inside the conversation', () => {
  const mk = () => driver(makeDeps({ faq }));

  it('answers mid-flow and lets the visitor resume', async () => {
    const d = mk();
    await d.send(act('role:founder'));
    expect(d.conv.state).toBe('IDENTIFY_GOAL');
    const r = await d.send(say('What is Pitch Practice?'));
    expect(r.text).toMatch(/refining how you present/);
    expect(d.conv.state).toBe('FAQ');
    expect(d.conv.resumeState).toBe('IDENTIFY_GOAL');
    expect(ids(r)).toContain('resume');
    expect(r.buttons?.some((b) => b.url?.startsWith('https://thepfclub.com'))).toBe(true);

    const back = await d.send(act('resume'));
    expect(d.conv.state).toBe('IDENTIFY_GOAL');
    expect(ids(back)).toContain('goal:mentorship');
    expect(d.conv.resumeState).toBeUndefined();
  });

  it('question-shaped text beats keyword intents ("how often are events held?")', async () => {
    const d = mk();
    const r = await d.send(say('How often are events held?'));
    expect(r.text).toMatch(/twice-monthly/);
  });

  it('plain navigation text still opens the flow', async () => {
    const d = mk();
    await d.send(say('events'));
    expect(d.conv.flow).toBe('event');
  });

  it('answers prices from plans.json', async () => {
    const d = mk();
    const r = await d.send(say('how much does the builder plan cost?'));
    expect(r.text).toContain('₹19,999 / year');
  });

  it('admits ignorance instead of guessing, and offers the team', async () => {
    const d = mk();
    const r = await d.send(say('Do you sponsor hackathons in Mumbai?'));
    expect(r.text).toMatch(/don't have verified information/);
    expect(ids(r)).toContain('next:human');
  });

  it('suggested question chips work', async () => {
    const d = mk();
    await d.send(act('next:faq'));
    expect(d.conv.state).toBe('FAQ');
    const r = await d.send(act('ask:mentorship'));
    expect(r.text).toMatch(/Group mentorship/);
    expect((await d.send(act('ask:nope'))).text).toBeTruthy();
  });
});

describe('helpful answer mode', () => {
  const retrieval = new KeywordFaq(buildFaqIndex(content), true);
  const off = 'Do you sponsor hackathons in Mumbai?';

  it('LLM sees the whole knowledge base and its answer is returned as AI-generated', async () => {
    const complete = vi.fn().mockResolvedValue('I cannot confirm sponsorships here, but the Primewise team can tell you.');
    const out = await new LlmFaq(retrieval, { complete }, () => {}, true).answer(off);
    expect(out?.kind).toBe('ai');
    const arg = complete.mock.calls[0]![0];
    expect(arg.system).toMatch(/Always give the visitor a useful answer/);
    expect(arg.user).toContain('What is Primewise Founders Club?');
    expect(arg.user).toContain('How much');
  });

  it('still drops invented prices and falls back to the closest verified topic', async () => {
    const llm = new LlmFaq(retrieval, { complete: async () => 'Sponsorship starts at ₹5,000.' }, () => {}, true);
    const out = await llm.answer('what mentorship options do you have for hackathons');
    expect(out?.kind).toBe('closest');
    expect(out?.answer).toMatch(/closest information/);
  });

  it('without an AI key, offers the closest verified topic instead of nothing', async () => {
    const out = await retrieval.answer('tell me something about mentors');
    expect(out).not.toBeNull();
    expect(out?.kind).toBe('closest');
  });

  it('keeps the old strict behaviour when helpful mode is off', async () => {
    const strict = new KeywordFaq(buildFaqIndex(content), false);
    expect(await strict.answer('tell me something about mentors')).toBeNull();
  });

  it('chat shows the team option prominently after an AI answer and a friendly dead end', async () => {
    const llm = new LlmFaq(retrieval, { complete: async () => 'In general, hackathon sponsors look for reach. The team can confirm specifics.' }, () => {}, true);
    const d = driver(makeDeps({ faq: llm, answerMode: 'helpful' }));
    const r = await d.send(say(off));
    expect(r.text).toMatch(/^In general/);
    expect(r.buttons?.find((b) => b.id === 'next:human')?.style).toBe('primary');
    const d2 = driver(makeDeps({ faq: new LlmFaq(retrieval, { complete: async () => 'NOT_FOUND' }, () => {}, true), answerMode: 'helpful' }));
    const r2 = await d2.send(say('zzqx plorp?'));
    expect(r2.text).not.toMatch(/don't have verified information/);
    expect(ids(r2)).toContain('next:human');
  });
});
