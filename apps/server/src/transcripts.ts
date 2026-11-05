import type { Deps } from './workflow/deps';
import { buildForm, type FormKind } from './workflow/forms';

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

const CONSENT_LABEL: Record<string, string> = {
  consentFollowUp: 'Agreed to be contacted',
  consentMarketing: 'Agreed to event news',
};

const FORM_KINDS: readonly string[] = ['meeting', 'handoff', 'application', 'event'];

/** The form as the visitor submitted it, field by field, for the chat log (Word export). */
export function describeForm(formId: string, values: Record<string, string | boolean>): string {
  if (!FORM_KINDS.includes(formId)) return `Submitted the ${formId} form`;
  const form = buildForm(formId as FormKind);
  const lines = form.fields.map((f) => {
    const v = values[f.name];
    if (v === undefined || v === '') return null;
    const label = CONSENT_LABEL[f.name] ?? f.label.replace(/\s*\(optional\)/i, '').replace(/[?.:]+$/, '');
    if (f.type === 'checkbox') return `${label}: ${v === true ? 'Yes' : 'No'}`;
    const shown = f.type === 'select' ? (f.options?.find((o) => o.value === v)?.label ?? String(v)) : String(v);
    return `${label}: ${shown}`;
  });
  return [`Submitted the form "${form.title}"`, ...lines.filter((l): l is string => l !== null)].join('\n');
}

/** Old rows were stored as "[action] id"; show them readably. */
export const tidyStoredText = (t: string): string =>
  t.replace(/^\[action\] (.+)$/, 'Pressed: $1').replace(/^\[form submitted\] (.+)$/, 'Submitted the $1 form').replace(/^\[start\]$/, 'Opened the chat');
