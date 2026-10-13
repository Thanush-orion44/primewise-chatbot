import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ChatEvent, Role } from './types';

const planSchema = z.object({
  id: z.string(),
  name: z.string(),
  priceInr: z.number().nonnegative(),
  period: z.enum(['month', 'year']),
  priceLabel: z.string(),
  tagline: z.string(),
  badge: z.string().nullable(),
  highlights: z.array(z.string()),
  checkoutUrl: z.string().url().nullable(),
  applicationRequired: z.boolean(),
  source: z.string().url(),
  verifiedOn: z.string(),
});

const offeringSchema = z.object({
  roles: z.array(z.enum(['founder', 'investor', 'member', 'explorer'])),
  label: z.string(),
  title: z.string(),
  text: z.string(),
  next: z.enum(['membership', 'events', 'meeting', 'human', 'faq']),
});

const eventSchema = z.object({
  id: z.string(),
  title: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  category: z.string().optional(),
  mode: z.string().optional(),
  summary: z.string().optional(),
  url: z.string().url(),
});

const faqEntrySchema = z.object({
  id: z.string(),
  question: z.string(),
  answer: z.string(),
  keywords: z.array(z.string()).default([]),
  source: z.string().url(),
  suggested: z.boolean().optional(),
});

const contactSchema = z.object({
  email: z.string().email(),
  phone: z.string(),
  hours: z.string(),
  offices: z.string(),
  /** WhatsApp numbers, any readable format; digits are used to build wa.me links. */
  whatsapp: z.array(z.string()).default([]),
});

export type FaqEntry = z.infer<typeof faqEntrySchema>;
export type Plan = z.infer<typeof planSchema>;
export type Offering = z.infer<typeof offeringSchema>;
export type NextAction = Offering['next'];

export interface Content {
  plans: Plan[];
  offerings: Record<string, Offering>;
  contact: z.infer<typeof contactSchema>;
  links: Record<string, string>;
  events: ChatEvent[];
  faq: FaqEntry[];
}

function readJson(dir: string, file: string): unknown {
  return JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
}

/** Loads and validates all structured knowledge. Throws on bad data so a broken deploy fails fast. */
export function loadContent(dir: string): Content {
  const plans = z.object({ plans: z.array(planSchema) }).parse(readJson(dir, 'plans.json')).plans;
  const offerings = z
    .object({ offerings: z.record(offeringSchema) })
    .parse(readJson(dir, 'offerings.json')).offerings;
  const contact = contactSchema.parse(readJson(dir, 'contact.json'));
  const links = z.record(z.string().url()).parse(
    Object.fromEntries(
      Object.entries(readJson(dir, 'links.json') as Record<string, string>).filter(
        ([k]) => !k.startsWith('_'),
      ),
    ),
  );
  const events = z.object({ events: z.array(eventSchema) }).parse(readJson(dir, 'events.json')).events;
  const faq = z.object({ faq: z.array(faqEntrySchema) }).parse(readJson(dir, 'faq.json')).faq;
  return { plans, offerings, contact, links, events, faq };
}

export function offeringsForRole(content: Content, role: Role): [string, Offering][] {
  return Object.entries(content.offerings).filter(([, o]) => o.roles.includes(role));
}

const inr = new Intl.NumberFormat('en-IN');
export const formatInr = (n: number): string => `₹${inr.format(n)}`;
