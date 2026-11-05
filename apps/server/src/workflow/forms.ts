import { z } from 'zod';
import type { Form, FormField } from '../types';

/** Bump when the consent wording changes, so each stored consent records exactly what was shown. */
export const CONSENT_TEXT_VERSION = 'v1-2026-10';

export type FormKind = 'meeting' | 'handoff' | 'application' | 'event';

export const TOPICS = [
  { value: 'membership', label: 'Membership' },
  { value: 'investor', label: 'Investor / founder introductions' },
  { value: 'partnership', label: 'Partnerships' },
  { value: 'events', label: 'Events' },
  { value: 'other', label: 'Something else' },
] as const;

export const REASONS = [
  { value: 'payment', label: 'Payment or checkout problem' },
  { value: 'account', label: 'Login or account help' },
  { value: 'general', label: 'Something else' },
] as const;

const NOTICE =
  'We use these details only to respond to this request. To have them deleted, email business@thepfclub.com.';

const f = (name: string, label: string, type: FormField['type'], extra: Partial<FormField> = {}): FormField => ({
  name,
  label,
  type,
  ...extra,
});

const CONSENT_FIELDS: FormField[] = [
  f('consentFollowUp', 'I agree that Primewise may contact me about this request and store these details.', 'checkbox', { required: true }),
  f('consentMarketing', 'Also send me news about Primewise events (optional).', 'checkbox'),
];

const FIELDS: Record<FormKind, { title: string; submit: string; fields: FormField[] }> = {
  meeting: {
    title: 'Request a conversation with the team',
    submit: 'Send request',
    fields: [
      f('name', 'Full name', 'text', { required: true, maxLength: 100 }),
      f('email', 'Email', 'email', { required: true, maxLength: 254 }),
      f('phone', 'Phone (10-digit Indian mobile)', 'tel', { required: true, maxLength: 20, placeholder: '98765 43210' }),
      f('company', 'Company (optional)', 'text', { maxLength: 150 }),
      f('topic', 'What would you like to discuss?', 'select', { required: true, options: [...TOPICS] }),
      f('message', 'Anything we should know? (optional)', 'textarea', { maxLength: 1000 }),
      ...CONSENT_FIELDS,
    ],
  },
  handoff: {
    title: 'Leave a message for the team',
    submit: 'Send message',
    fields: [
      f('name', 'Full name', 'text', { required: true, maxLength: 100 }),
      f('email', 'Email', 'email', { required: true, maxLength: 254 }),
      f('phone', 'Phone (10-digit Indian mobile)', 'tel', { required: true, maxLength: 20, placeholder: '98765 43210' }),
      f('reason', 'What is this about?', 'select', { required: true, options: [...REASONS] }),
      f('message', 'How can we help?', 'textarea', { required: true, maxLength: 1000 }),
      ...CONSENT_FIELDS,
    ],
  },
  event: {
    title: 'Keep me posted about this event',
    submit: 'Save my interest',
    fields: [
      f('name', 'Full name', 'text', { required: true, maxLength: 100 }),
      f('email', 'Email', 'email', { required: true, maxLength: 254 }),
      f('phone', 'Phone (10-digit Indian mobile)', 'tel', { required: true, maxLength: 20, placeholder: '98765 43210' }),
      ...CONSENT_FIELDS,
    ],
  },
  application: {
    title: 'Apply for this plan',
    submit: 'Submit application',
    fields: [
      f('name', 'Full name', 'text', { required: true, maxLength: 100 }),
      f('email', 'Email', 'email', { required: true, maxLength: 254 }),
      f('phone', 'Phone (10-digit Indian mobile)', 'tel', { required: true, maxLength: 20, placeholder: '98765 43210' }),
      f('company', 'Company', 'text', { required: true, maxLength: 150 }),
      f('designation', 'Your role', 'text', { required: true, maxLength: 100 }),
      f('message', 'Tell us about your business and goals (optional)', 'textarea', { maxLength: 1000 }),
      ...CONSENT_FIELDS,
    ],
  },
};

export function buildForm(
  kind: FormKind,
  state: { values?: Record<string, string | boolean>; errors?: Record<string, string> } = {},
): Form {
  const d = FIELDS[kind];
  return { id: kind, title: d.title, submitLabel: d.submit, fields: d.fields, notice: NOTICE, ...state };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export interface ContactData {
  name: string;
  email: string;
  phone: string;
  company?: string;
  designation?: string;
  topic?: string;
  reason?: string;
  message?: string;
  consentMarketing: boolean;
}

const text = (max: number) => z.string().trim().max(max);
const optional = (max: number) => text(max).optional().transform((v) => (v ? v : undefined));

const base = {
  name: text(100).min(2, 'Please enter your name.'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .email('Please enter a valid email address.'),
  phone: z
    .string({ required_error: 'Please enter your phone number.' })
    .trim()
    .max(20)
    .transform((v) => v.replace(/[\s().-]/g, ''))
    .transform((v) => /^(?:\+?91|0)?([6-9]\d{9})$/.exec(v)?.[1] ?? null)
    .refine((v): v is string => v !== null, 'Please enter a valid 10-digit Indian mobile number.')
    .transform((v) => `+91${v}`),
  message: optional(1000),
  consentFollowUp: z.literal(true, { errorMap: () => ({ message: 'We need your agreement to contact you.' }) }),
  consentMarketing: z.boolean().optional().default(false),
};

const SCHEMAS = {
  meeting: z.object({
    ...base,
    company: optional(150),
    topic: z.enum(TOPICS.map((t) => t.value) as [string, ...string[]], { errorMap: () => ({ message: 'Please choose a topic.' }) }),
  }),
  handoff: z.object({
    ...base,
    message: text(1000).min(5, 'Please tell us how we can help.'),
    reason: z.enum(REASONS.map((t) => t.value) as [string, ...string[]], { errorMap: () => ({ message: 'Please choose an option.' }) }),
  }),
  event: z.object({ ...base }),
  application: z.object({
    ...base,
    company: text(150).min(2, 'Please enter your company.'),
    designation: text(100).min(2, 'Please enter your role.'),
  }),
};

export type ValidationResult =
  | { ok: true; data: ContactData }
  | { ok: false; errors: Record<string, string> };

export function validateForm(kind: FormKind, values: Record<string, string | boolean>): ValidationResult {
  const parsed = SCHEMAS[kind].safeParse(values);
  if (parsed.success) return { ok: true, data: parsed.data as ContactData };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? 'form');
    if (!errors[key]) errors[key] = issue.message;
  }
  return { ok: false, errors };
}

/** Values safe to echo back into a re-rendered form (strings and booleans only, bounded). */
export function echoValues(values: Record<string, string | boolean>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(values)) {
    if (k === 'website') continue;
    out[k] = typeof v === 'string' ? v.slice(0, 1000) : v;
  }
  return out;
}
