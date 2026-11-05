import { describe, expect, it, vi } from 'vitest';
import { loadContent } from '../src/content';
import { buildFaqIndex, KeywordFaq, tokenize } from '../src/workflow/faq';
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
  const helpful = new KeywordFaq(buildFaqIndex(content), true);

  it('offers the closest verified topic instead of nothing', async () => {
    const out = await helpful.answer('tell me something about mentors');
    expect(out?.kind).toBe('closest');
    expect(out?.answer).toMatch(/closest information/);
  });

  it('keeps exact verified answers exact', async () => {
    const out = await helpful.answer('what is chapter connect');
    expect(out?.kind).toBe('verified');
  });

  it('strict mode still returns nothing for loose matches', async () => {
    expect(await new KeywordFaq(buildFaqIndex(content), false).answer('tell me something about mentors')).toBeNull();
  });

  it('chat shows the team option prominently after a closest-topic answer, and a friendly dead end otherwise', async () => {
    const d = driver(makeDeps({ faq: helpful, answerMode: 'helpful' }));
    const r = await d.send(say('tell me something about mentors'));
    expect(r.buttons?.find((b) => b.id === 'next:human')?.style).toBe('primary');
    const d2 = driver(makeDeps({ faq: helpful, answerMode: 'helpful' }));
    const r2 = await d2.send(say('zzqx plorp?'));
    expect(r2.text).not.toMatch(/don't have verified information/);
    expect(ids(r2)).toContain('next:human');
  });
});
