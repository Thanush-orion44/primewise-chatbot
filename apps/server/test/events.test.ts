import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/store';
import { StaticEventProvider } from '../src/workflow/events-provider';
import { act, driver, makeDeps, NOW, RecordingNotifier, say } from './helpers';

const good = { name: 'Asha Rao', email: 'asha@example.com', phone: '9876543210', consentFollowUp: true, website: '' };

describe('phase 5: events', () => {
  it('lists upcoming events from the provider with dates', async () => {
    const d = driver();
    const r = await d.send(act('next:events'));
    expect(d.conv.state).toBe('EVENT_LIST');
    expect(r.cards?.map((c) => c.title)).toEqual(['Founders Chapter Connect', 'Founders Networking Event (India)', 'Founder Pitch Lab']);
    expect(r.cards?.[0]?.subtitle).toMatch(/Thu, 15 Oct,? 2026/);
  });

  it('hides past events (today = 2026-10-10 IST; move the clock forward)', async () => {
    const later = new Date('2026-10-18T06:00:00Z');
    const base = makeDeps();
    const d = driver({ ...base, now: () => later });
    const r = await d.send(act('next:events'));
    expect(r.cards?.map((c) => c.title)).toEqual(['Founder Pitch Lab']);
  });

  it('says so honestly when there are no events', async () => {
    const d = driver({ ...makeDeps(), events: new StaticEventProvider([]) });
    const r = await d.send(say('upcoming events'));
    expect(r.cards).toBeUndefined();
    expect(r.text).toMatch(/don't see any upcoming events/);
  });

  it('event detail links to the real registration page and does not pretend to register', async () => {
    const d = driver();
    await d.send(act('next:events'));
    const r = await d.send(act('event:founder-pitch-lab-2026-10-22'));
    expect(r.buttons?.find((b) => b.style === 'primary')?.url).toBe('https://thepfclub.com/etn/founder-pitch-lab-2/');
    expect(r.text).toMatch(/handled on the event page/);
  });

  it('unknown or past event ids fall back to the list', async () => {
    const d = driver();
    const r = await d.send(act('event:nope'));
    expect(d.conv.state).toBe('EVENT_LIST');
    expect(r.cards?.length).toBeGreaterThan(0);
  });

  it('records interest for the selected event and tells the visitor to register on the site', async () => {
    const store = new MemoryStore(() => NOW);
    const notifier = new RecordingNotifier();
    const d = driver(makeDeps({ store, notifier }));
    await d.send(act('event:founder-pitch-lab-2026-10-22'));
    const form = await d.send(act('next:eventinterest'));
    expect(d.conv.state).toBe('EVENT_COLLECT');
    expect(form.form?.id).toBe('event');
    const r = await d.send({ type: 'form', formId: 'event', values: good });
    expect(d.conv.state).toBe('EVENT_CONFIRM');
    expect(r.text).toMatch(/Registration itself is completed on the event page/);
    expect(store.listEventInterests()[0]).toMatchObject({ eventId: 'founder-pitch-lab-2026-10-22', email: 'asha@example.com' });
    expect(store.listLeads()[0]).toMatchObject({ source: 'event' });
    expect(notifier.events[0]).toMatchObject({ type: 'event_interest', eventTitle: 'Founder Pitch Lab' });
  });

  it('refuses to save interest if the event has meanwhile passed', async () => {
    let now = NOW;
    const store = new MemoryStore(() => NOW);
    const d = driver({ ...makeDeps({ store }), now: () => now });
    await d.send(act('event:founder-pitch-lab-2026-10-22'));
    await d.send(act('next:eventinterest'));
    now = new Date('2026-10-30T00:00:00Z');
    const r = await d.send({ type: 'form', formId: 'event', values: good });
    expect(r.text).toMatch(/couldn't save/);
    expect(store.listEventInterests()).toHaveLength(0);
  });

  it('"Keep me posted" without a selected event goes back to the list', async () => {
    const d = driver();
    await d.send(act('next:eventinterest'));
    expect(d.conv.state).toBe('EVENT_LIST');
  });
});
