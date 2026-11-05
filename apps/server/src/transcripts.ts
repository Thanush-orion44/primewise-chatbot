import type { Deps } from './workflow/deps';

const ROLE_LABEL: Record<string, string> = {
  founder: "I'm a founder",
  investor: "I'm an investor",
  member: "I'm already a member",
  explorer: "I'm exploring Primewise",
};

const NEXT_LABEL: Record<string, string> = {
  membership: 'Explore membership',
  events: 'See upcoming events',
  meeting: "Let's schedule a meeting",
  human: 'Talk to the team',
  faq: 'Ask a question',
  message: 'Leave a message',
  eventinterest: 'Keep me posted',
};

const SIMPLE: Record<string, string> = {
  menu: 'Main menu',
  human: 'Talk to the team',
  resume: 'Continue where I left off',
  skip: 'Skip this',
};

/** What a button press means in plain words, for the chat log. Never includes personal details. */
export async function describeAction(id: string, deps: Deps): Promise<string> {
  const [kind, ...rest] = id.split(':');
  const key = rest.join(':');
  let label: string | undefined;
  if (kind === 'role') label = ROLE_LABEL[key];
  else if (kind === 'goal') label = deps.content.offerings[key]?.label;
  else if (kind === 'next') label = NEXT_LABEL[key];
  else if (kind === 'plan') label = deps.content.plans.find((p) => p.id === key)?.name;
  else if (kind === 'ask') label = deps.content.faq.find((f) => f.id === key)?.question;
  else if (kind === 'event') label = (await deps.events.get(key, deps.now()).catch(() => null))?.title;
  else label = SIMPLE[id];
  return `Pressed: ${label ?? id}`;
}

export const describeForm = (formId: string): string => `Submitted the ${formId} form`;

/** Old rows were stored as "[action] id"; show them readably. */
export const tidyStoredText = (t: string): string =>
  t.replace(/^\[action\] (.+)$/, 'Pressed: $1').replace(/^\[form submitted\] (.+)$/, 'Submitted the $1 form').replace(/^\[start\]$/, 'Opened the chat');
