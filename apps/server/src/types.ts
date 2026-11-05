export type Role = 'founder' | 'investor' | 'member' | 'explorer';

export type StateName =
  | 'WELCOME'
  | 'IDENTIFY_GOAL'
  | 'SELECT_NEXT_ACTION'
  | 'MEMBERSHIP_COMPARE'
  | 'MEMBERSHIP_COLLECT'
  | 'MEMBERSHIP_CHECKOUT'
  | 'MEMBERSHIP_CONFIRM'
  | 'EVENT_LIST'
  | 'EVENT_COLLECT'
  | 'EVENT_CONFIRM'
  | 'MEETING_COLLECT'
  | 'MEETING_CONFIRM'
  | 'FAQ'
  | 'HUMAN_HANDOFF'
  | 'HANDOFF_COLLECT'
  | 'HANDOFF_CONFIRM';

export type LeadStatus = 'new' | 'qualifying' | 'captured' | 'checkout_started' | 'converted';

export interface Conversation {
  id: string;
  state: StateName;
  role?: Role;
  goal?: string;
  flow?: 'membership' | 'event' | 'meeting' | 'faq' | 'handoff';
  selectedPlan?: string | null;
  selectedEventId?: string | null;
  handoffReason?: string;
  /** State to return to after an FAQ detour. */
  resumeState?: StateName;
  leadId?: string;
  /** References (PW-XXXXXXXX) shown to the visitor after each form they submitted. */
  refs?: string[];
  leadStatus: LeadStatus;
  turnCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Button {
  id: string;
  label: string;
  /** If set, the widget renders an external link instead of sending an action. */
  url?: string;
  style?: 'primary' | 'chip';
}

export interface Card {
  title: string;
  subtitle?: string;
  badge?: string;
  price?: string;
  body?: string;
  bullets?: string[];
  /** Action sent when the card button is pressed. */
  actionId?: string;
  /** External link for the card button. */
  url?: string;
  ctaLabel?: string;
}

export interface FormField {
  name: string;
  label: string;
  type: 'text' | 'email' | 'tel' | 'textarea' | 'checkbox' | 'select';
  required?: boolean;
  maxLength?: number;
  options?: { value: string; label: string }[];
  placeholder?: string;
}

export interface Form {
  id: string;
  title: string;
  submitLabel: string;
  fields: FormField[];
  /** Pre-filled values, used when a submission failed validation. */
  values?: Record<string, string | boolean>;
  /** Field name -> message, used when a submission failed validation. */
  errors?: Record<string, string>;
  /** Short privacy notice shown above the submit button. */
  notice?: string;
}

export interface Reply {
  text?: string;
  buttons?: Button[];
  cards?: Card[];
  form?: Form;
}

export type UserInput =
  | { type: 'start' }
  | { type: 'action'; id: string }
  | { type: 'text'; text: string }
  | { type: 'form'; formId: string; values: Record<string, string | boolean> };

export interface ChatEvent {
  id: string;
  title: string;
  /** ISO date (YYYY-MM-DD), IST. */
  date: string;
  category?: string;
  mode?: string;
  summary?: string;
  url: string;
}
