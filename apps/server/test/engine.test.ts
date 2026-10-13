import { describe, expect, it } from 'vitest';
import { act, driver, ids, say } from './helpers';

describe('phase 1: core conversation flow', () => {
  it('opens with the welcome screen and the four visitor types', async () => {
    const d = driver();
    const r = await d.send({ type: 'start' });
    expect(d.conv.state).toBe('WELCOME');
    expect(ids(r)).toEqual(
      expect.arrayContaining(['role:founder', 'role:investor', 'role:member', 'role:explorer']),
    );
    expect(r.text).toMatch(/from Primewise Founders Club/i);
    expect(r.text).toContain('Riya');
  });

  it('founder -> goal -> next action, recommending per goal', async () => {
    const d = driver();
    await d.send({ type: 'start' });
    const goals = await d.send(act('role:founder'));
    expect(d.conv.state).toBe('IDENTIFY_GOAL');
    expect(ids(goals)).toContain('goal:mentorship');
    expect(ids(goals)).toContain('skip');

    const next = await d.send(act('goal:mentorship'));
    expect(d.conv.state).toBe('SELECT_NEXT_ACTION');
    expect(d.conv.goal).toBe('mentorship');
    // mentorship recommends membership first
    expect(next.buttons?.[0]?.id).toBe('next:membership');
    expect(next.buttons?.[0]?.style).toBe('primary');
  });

  it('investor goals are different from founder goals and a founder goal is rejected for investors', async () => {
    const d = driver();
    await d.send(act('role:investor'));
    await d.send(act('goal:mentorship')); // founder-only goal
    expect(d.conv.goal).toBeUndefined();
    expect(d.conv.state).toBe('IDENTIFY_GOAL');
    await d.send(act('goal:inv_founders'));
    expect(d.conv.goal).toBe('inv_founders');
  });

  it('explorers skip the questionnaire', async () => {
    const d = driver();
    const r = await d.send(act('role:explorer'));
    expect(d.conv.state).toBe('SELECT_NEXT_ACTION');
    expect(r.text).toMatch(/Primewise Founders Club is a curated/);
  });

  it('visitors can skip the goal question', async () => {
    const d = driver();
    await d.send(act('role:founder'));
    await d.send(act('skip'));
    expect(d.conv.state).toBe('SELECT_NEXT_ACTION');
  });

  it('main menu resets everything', async () => {
    const d = driver();
    await d.send(act('role:founder'));
    await d.send(act('goal:pitch'));
    await d.send(act('menu'));
    expect(d.conv.state).toBe('WELCOME');
    expect(d.conv.role).toBeUndefined();
    expect(d.conv.goal).toBeUndefined();
  });

  it('human help is reachable from any state and shows real contact details', async () => {
    const d = driver();
    await d.send(act('role:founder'));
    const r = await d.send(say('I want to talk to a human'));
    expect(d.conv.state).toBe('HUMAN_HANDOFF');
    expect(r.text).toContain('business@thepfclub.com');
    expect(r.buttons?.some((b) => b.url?.startsWith('mailto:'))).toBe(true);
    expect(r.buttons?.some((b) => b.url === 'tel:+919315500498')).toBe(true);
    expect(r.text).toContain('+91-9634304579');
    expect(r.buttons?.some((b) => b.url === 'https://wa.me/919634304579')).toBe(true);
    expect(r.text).not.toContain('9999149100');
    expect(r.buttons?.some((b) => b.label === 'Connect over WhatsApp')).toBe(true);
  });

  it('understands role statements typed as free text', async () => {
    const d = driver();
    await d.send(say("I'm a founder"));
    expect(d.conv.role).toBe('founder');
    expect(d.conv.state).toBe('IDENTIFY_GOAL');
  });

  it('ignores malformed or unknown actions without crashing', async () => {
    const d = driver();
    await d.send(act('role:wizard'));
    await d.send(act('bogus'));
    await d.send(act('goal:'));
    expect(d.conv.state).toBe('WELCOME');
  });
});
