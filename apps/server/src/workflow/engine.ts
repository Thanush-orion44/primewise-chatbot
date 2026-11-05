import { offeringsForRole, type NextAction, type Plan } from '../content';
import { recommendPlan } from './recommend';
import { furthest } from '../store';
import type { Button, Card, Conversation, Reply, Role, StateName, UserInput } from '../types';
import type { Deps, FaqAnswer } from './deps';
import {
  buildForm,
  CONSENT_TEXT_VERSION,
  echoValues,
  validateForm,
  type ContactData,
  type FormKind,
} from './forms';

/**
 * Deterministic conversation engine. Every transition is decided here, never by an LLM.
 * `step` is the only entry point: (conversation, input) -> (conversation, reply).
 */

export interface StepResult {
  conv: Conversation;
  reply: Reply;
}

export function newConversation(id: string, now: Date): Conversation {
  const t = now.toISOString();
  return { id, state: 'WELCOME', leadStatus: 'new', turnCount: 0, createdAt: t, updatedAt: t };
}

export async function step(prev: Conversation, input: UserInput, deps: Deps): Promise<StepResult> {
  const conv: Conversation = {
    ...prev,
    turnCount: prev.turnCount + 1,
    updatedAt: deps.now().toISOString(),
  };
  const reply = await route(conv, input, deps);
  return { conv, reply };
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

async function route(conv: Conversation, input: UserInput, deps: Deps): Promise<Reply> {
  switch (input.type) {
    case 'start':
      return toState(conv, 'WELCOME', deps, { reset: true });
    case 'action':
      return onAction(conv, input.id, deps);
    case 'text':
      return onText(conv, input.text, deps);
    case 'form':
      return onForm(conv, input.formId, input.values, deps);
  }
}

async function onAction(conv: Conversation, id: string, deps: Deps): Promise<Reply> {
  if (id === 'menu') return toState(conv, 'WELCOME', deps, { reset: true });
  if (id === 'human') return toState(conv, 'HUMAN_HANDOFF', deps);
  if (id === 'resume') {
    const target = conv.resumeState ?? 'SELECT_NEXT_ACTION';
    conv.resumeState = undefined;
    return toState(conv, target, deps);
  }
  if (id === 'skip') return toState(conv, 'SELECT_NEXT_ACTION', deps);

  const [kind, arg] = splitOnce(id, ':');
  switch (kind) {
    case 'role':
      return isRole(arg) ? setRole(conv, arg, deps) : render(conv, deps);
    case 'goal':
      return setGoal(conv, arg, deps);
    case 'next':
      return onNext(conv, arg, deps);
    case 'plan':
      return selectPlan(conv, arg, deps);
    case 'event':
      return selectEvent(conv, arg, deps);
    case 'ask': {
      const entry = deps.content.faq.find((f) => f.id === arg);
      return entry
        ? faqReply(conv, { answer: entry.answer, sourceUrl: entry.source })
        : render(conv, deps);
    }
    default:
      return render(conv, deps);
  }
}

async function onText(conv: Conversation, text: string, deps: Deps): Promise<Reply> {
  const intent = await deps.intent.classify(text);
  switch (intent) {
    case 'human':
      return toState(conv, 'HUMAN_HANDOFF', deps);
    case 'menu':
    case 'greeting':
      return toState(conv, 'WELCOME', deps, { reset: true });
    case 'role_founder':
      return setRole(conv, 'founder', deps);
    case 'role_investor':
      return setRole(conv, 'investor', deps);
    case 'role_member':
      return setRole(conv, 'member', deps);
    case 'role_explorer':
      return setRole(conv, 'explorer', deps);
    case 'membership':
    case 'events':
    case 'meeting': {
      // "How often are events held?" is a question, not a request to open the events list.
      if (looksLikeQuestion(text)) {
        const answer = await deps.faq.answer(text);
        if (answer) return faqReply(conv, answer);
      }
      return onNext(conv, intent, deps);
    }
    default:
      return answerFaq(conv, text, deps);
  }
}

// ---------------------------------------------------------------------------
// FAQ detours: answer from verified knowledge, then offer to resume where the visitor was.
// ---------------------------------------------------------------------------

const RESUMABLE: ReadonlySet<StateName> = new Set([
  'IDENTIFY_GOAL',
  'SELECT_NEXT_ACTION',
  'MEMBERSHIP_COMPARE',
  'MEMBERSHIP_COLLECT',
  'EVENT_LIST',
  'EVENT_COLLECT',
  'MEETING_COLLECT',
  'HANDOFF_COLLECT',
]);

const QUESTION_START = /^(what|how|why|when|where|who|which|can|could|do|does|is|are|will|would|should|tell me|explain)\b/i;
export const looksLikeQuestion = (t: string): boolean => t.includes('?') || QUESTION_START.test(t.trim());

async function answerFaq(conv: Conversation, text: string, deps: Deps): Promise<Reply> {
  const answer = await deps.faq.answer(text);
  if (answer) return faqReply(conv, answer);
  enterFaq(conv);
  const { contact } = deps.content;
  return {
    text:
      deps.answerMode === 'helpful'
        ? `That's one the Primewise team is best placed to answer, so they can give you an exact reply. You can write to ${contact.email} or leave a message and they'll get back to you.`
        : "I don't have verified information on that, and I'd rather not guess. " +
          `The Primewise team can answer directly at ${contact.email}.`,
    buttons: faqExitButtons(conv, { human: true }),
  };
}

function enterFaq(conv: Conversation): void {
  if (RESUMABLE.has(conv.state)) conv.resumeState = conv.state;
  conv.state = 'FAQ';
}

function faqReply(conv: Conversation, answer: FaqAnswer): Reply {
  enterFaq(conv);
  const buttons: Button[] = [];
  if (answer.sourceUrl) buttons.push(link('Read more', answer.sourceUrl));
  buttons.push(...faqExitButtons(conv, { human: answer.kind === 'ai' || answer.kind === 'closest' }));
  return { text: answer.answer, buttons };
}

function faqExitButtons(conv: Conversation, opts: { human: boolean }): Button[] {
  const out: Button[] = [];
  if (conv.resumeState) out.push(action('resume', 'Continue where I left off', 'primary'));
  out.push(action('next:human', 'Talk to the team', opts.human ? 'primary' : 'chip'));
  out.push(menuButton());
  return out;
}

function faqPrompt(deps: Deps): Reply {
  const suggested = deps.content.faq.filter((f) => f.suggested).slice(0, 6);
  return {
    text: 'Ask me anything about Primewise: membership, events, mentorship and more. Type your question, or pick one:',
    buttons: [
      ...suggested.map((f) => action(`ask:${f.id}`, f.question, 'chip')),
      menuButton(),
    ],
  };
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

function toState(
  conv: Conversation,
  state: StateName,
  deps: Deps,
  opts: { reset?: boolean } = {},
): Promise<Reply> {
  if (opts.reset) {
    conv.role = undefined;
    conv.goal = undefined;
    conv.flow = undefined;
    conv.selectedPlan = null;
    conv.selectedEventId = null;
    conv.resumeState = undefined;
  }
  conv.state = state;
  return render(conv, deps);
}

function setRole(conv: Conversation, role: Role, deps: Deps): Promise<Reply> {
  conv.role = role;
  conv.goal = undefined;
  if (conv.leadStatus === 'new') conv.leadStatus = 'qualifying';
  if (role === 'explorer') {
    conv.goal = 'explorer_overview';
    return toState(conv, 'SELECT_NEXT_ACTION', deps);
  }
  return toState(conv, 'IDENTIFY_GOAL', deps);
}

function setGoal(conv: Conversation, key: string | undefined, deps: Deps): Promise<Reply> {
  const offering = key ? deps.content.offerings[key] : undefined;
  const allowed = offering && conv.role && offering.roles.includes(conv.role);
  if (!offering || !allowed) return render(conv, deps);
  conv.goal = key;
  return toState(conv, 'SELECT_NEXT_ACTION', deps);
}

async function onNext(conv: Conversation, kind: string | undefined, deps: Deps): Promise<Reply> {
  switch (kind) {
    case 'human':
      return toState(conv, 'HUMAN_HANDOFF', deps);
    case 'message':
      conv.flow = 'handoff';
      return toState(conv, 'HANDOFF_COLLECT', deps);
    case 'meeting':
      conv.flow = 'meeting';
      return toState(conv, 'MEETING_COLLECT', deps);
    case 'membership':
      conv.flow = 'membership';
      return toState(conv, 'MEMBERSHIP_COMPARE', deps);
    case 'events':
      conv.flow = 'event';
      conv.selectedEventId = null;
      return toState(conv, 'EVENT_LIST', deps);
    case 'eventinterest':
      return conv.selectedEventId ? toState(conv, 'EVENT_COLLECT', deps) : toState(conv, 'EVENT_LIST', deps);
    case 'faq':
      return toState(conv, 'FAQ', deps);
    default:
      return render(conv, deps);
  }
}

// ---------------------------------------------------------------------------
// Forms: validate, persist with consent, notify the team, and only then confirm.
// ---------------------------------------------------------------------------

interface CollectSpec {
  kind: FormKind;
  flow: NonNullable<Conversation['flow']>;
  confirm: StateName;
}

const COLLECT: Partial<Record<StateName, CollectSpec>> = {
  MEETING_COLLECT: { kind: 'meeting', flow: 'meeting', confirm: 'MEETING_CONFIRM' },
  HANDOFF_COLLECT: { kind: 'handoff', flow: 'handoff', confirm: 'HANDOFF_CONFIRM' },
  EVENT_COLLECT: { kind: 'event', flow: 'event', confirm: 'EVENT_CONFIRM' },
  MEMBERSHIP_COLLECT: { kind: 'application', flow: 'membership', confirm: 'MEMBERSHIP_CONFIRM' },
};

const shortRef = (id: string): string => `PW-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

async function onForm(
  conv: Conversation,
  formId: string,
  values: Record<string, string | boolean>,
  deps: Deps,
): Promise<Reply> {
  const spec = COLLECT[conv.state];
  if (!spec || formId !== spec.kind) return render(conv, deps);

  // Honeypot: real visitors never see this field. Pretend it worked, store nothing.
  const trap = values['website'];
  if (typeof trap === 'string' && trap.trim() !== '') {
    conv.state = spec.confirm;
    return confirmReply(spec, { name: 'there', email: 'your email' } as ContactData, shortRef(conv.id), deps);
  }

  const v = validateForm(spec.kind, values);
  if (!v.ok) {
    return {
      text: 'Please check the highlighted fields.',
      form: buildForm(spec.kind, { values: echoValues(values), errors: v.errors }),
      buttons: [menuButton()],
    };
  }

  let reference: string;
  try {
    reference = await persistSubmission(conv, spec, v.data, deps);
  } catch (e) {
    deps.logError?.(e);
    return {
      text: `Sorry, I couldn't save that just now. Please try again, or email ${deps.content.contact.email}.`,
      form: buildForm(spec.kind, { values: echoValues(values) }),
      buttons: [menuButton()],
    };
  }
  conv.refs = [...(conv.refs ?? []), reference];
  conv.state = spec.confirm;
  return confirmReply(spec, v.data, reference, deps);
}

async function persistSubmission(
  conv: Conversation,
  spec: CollectSpec,
  d: ContactData,
  deps: Deps,
): Promise<string> {
  const { store } = deps;
  const lead = await store.upsertLead({
    email: d.email,
    name: d.name,
    phone: d.phone,
    company: d.company,
    designation: d.designation,
    role: conv.role,
    goal: conv.goal,
    source: spec.flow,
    status: 'captured',
    notes: spec.kind === 'application' ? `Applied for plan: ${conv.selectedPlan ?? 'unknown'}. ${d.message ?? ''}`.trim() : d.message,
    conversationId: conv.id,
  });
  conv.leadId = lead.id;
  conv.leadStatus = 'captured';

  await store.recordConsent({ conversationId: conv.id, email: d.email, purpose: 'follow_up', textVersion: CONSENT_TEXT_VERSION });
  if (d.consentMarketing) {
    await store.recordConsent({ conversationId: conv.id, email: d.email, purpose: 'marketing', textVersion: CONSENT_TEXT_VERSION });
  }

  let reference: string;
  if (spec.kind === 'event') {
    const ev = conv.selectedEventId ? await deps.events.get(conv.selectedEventId, deps.now()) : null;
    if (!ev) throw new Error('event no longer available');
    const row = await store.createEventInterest({
      conversationId: conv.id,
      email: d.email,
      eventId: ev.id,
      eventTitle: ev.title,
      eventDate: ev.date,
    });
    reference = shortRef(row.id);
    await safeNotify(deps, { type: 'event_interest', reference, name: d.name, email: d.email, eventTitle: ev.title, eventDate: ev.date });
  } else if (spec.kind === 'application') {
    reference = shortRef(lead.id);
    await safeNotify(deps, {
      type: 'membership_application',
      reference,
      name: d.name,
      email: d.email,
      plan: conv.selectedPlan ?? 'unknown',
      company: d.company,
    });
  } else if (spec.kind === 'meeting') {
    const m = await store.createMeeting({ conversationId: conv.id, email: d.email, name: d.name, topic: d.topic ?? 'other', message: d.message });
    reference = shortRef(m.id);
    await safeNotify(deps, { type: 'meeting_request', reference, name: d.name, email: d.email, topic: d.topic ?? 'other', message: d.message });
  } else {
    const t = await store.createTicket({ conversationId: conv.id, email: d.email, name: d.name, reason: d.reason ?? 'general', message: d.message ?? '' });
    reference = shortRef(t.id);
    await safeNotify(deps, { type: 'support_ticket', reference, name: d.name, email: d.email, reason: d.reason ?? 'general', message: d.message ?? '' });
  }
  return reference;
}

/** The record is already saved; a notification failure must not turn into a failed submission. */
async function safeNotify(deps: Deps, event: Parameters<Deps['notifier']['notify']>[0]): Promise<void> {
  try {
    await deps.notifier.notify(event);
  } catch (e) {
    deps.logError?.(e);
  }
}

function confirmReply(spec: CollectSpec, d: ContactData, reference: string, deps: Deps): Reply {
  const first = d.name.split(/\s+/)[0] ?? 'there';
  const { contact, links } = deps.content;
  const what =
    spec.kind === 'meeting'
      ? "I've passed your request to the Primewise team. This is a request, not a confirmed slot: they'll contact you to arrange a time."
      : spec.kind === 'event'
        ? "I've noted your interest and passed it to the Primewise team. Registration itself is completed on the event page, so please register there to secure your place."
        : spec.kind === 'application'
        ? "Your application is with the Primewise team. They review each profile before approval, and approval isn't guaranteed."
        : "I've passed your message to the Primewise team.";
  const buttons: Button[] = [];
  if (spec.kind === 'meeting' && links['booking']) buttons.push(link('Pick a time yourself', links['booking']));
  buttons.push(menuButton());
  return {
    text: `Thanks, ${first}. ${what}\n\nReference: ${reference}\nThey'll reply to ${d.email}. Team hours: ${contact.hours}.`,
    buttons,
  };
}

// ---------------------------------------------------------------------------
// Rendering: every state can be re-rendered from the saved conversation.
// ---------------------------------------------------------------------------

export async function render(conv: Conversation, deps: Deps): Promise<Reply> {
  switch (conv.state) {
    case 'WELCOME':
      return welcome();
    case 'IDENTIFY_GOAL':
      return identifyGoal(conv, deps);
    case 'HUMAN_HANDOFF':
      return humanHandoff(deps);
    case 'FAQ':
      return faqPrompt(deps);
    case 'EVENT_LIST':
      return eventList(conv, deps);
    case 'EVENT_COLLECT':
      return eventCollect(conv, deps);
    case 'MEMBERSHIP_COMPARE':
      return membershipCompare(conv, deps);
    case 'MEMBERSHIP_COLLECT':
      return applicationForm(conv, deps);
    case 'MEMBERSHIP_CHECKOUT':
      return checkoutReply(conv, deps);
    case 'MEETING_COLLECT':
      return meetingCollect(deps);
    case 'HANDOFF_COLLECT':
      return {
        text: 'Leave your details and the team will get back to you.',
        form: buildForm('handoff'),
        buttons: [menuButton()],
      };
    default:
      return selectNextAction(conv, deps);
  }
}

function welcome(): Reply {
  return {
    text:
      "Hi, I'm Riya, from Primewise Founders Club. I can help you explore " +
      'our community, membership plans, upcoming events, or arrange a conversation with our team.\n\n' +
      'What brings you here today?',
    buttons: [
      action('role:founder', "I'm a founder", 'primary'),
      action('role:investor', "I'm an investor", 'primary'),
      action('role:member', "I'm already a member", 'primary'),
      action('role:explorer', "I'm exploring Primewise", 'primary'),
      action('next:membership', 'Membership', 'chip'),
      action('next:events', 'Events', 'chip'),
      action('next:meeting', 'Book a meeting', 'chip'),
    ],
  };
}

function identifyGoal(conv: Conversation, deps: Deps): Reply {
  const role = conv.role ?? 'founder';
  const options = offeringsForRole(deps.content, role);
  const prompt: Record<Role, string> = {
    founder: "Great to meet you. What's your main goal right now?",
    investor: 'Welcome. What are you most interested in?',
    member: 'Welcome back. What do you need help with?',
    explorer: 'What would you like to know?',
  };
  return {
    text: prompt[role],
    buttons: [
      ...options.map(([key, o]) => action(`goal:${key}`, o.label, 'primary')),
      action('skip', 'Skip this', 'chip'),
      menuButton(),
    ],
  };
}

const NEXT_LABEL: Record<Exclude<NextAction, 'faq'>, string> = {
  membership: 'Explore membership',
  events: 'See upcoming events',
  meeting: 'Book a meeting',
  human: 'Talk to the team',
};

function defaultNext(role: Role | undefined): NextAction {
  return role === 'investor' ? 'meeting' : 'events';
}

function selectNextAction(conv: Conversation, deps: Deps): Reply {
  const offering = conv.goal ? deps.content.offerings[conv.goal] : undefined;
  const recommended: NextAction = offering?.next ?? defaultNext(conv.role);
  const order: NextAction[] = ['membership', 'events', 'meeting'];
  const ordered = [recommended, ...order.filter((n) => n !== recommended)].filter(
    (n): n is Exclude<NextAction, 'faq' | 'human'> => n !== 'faq' && n !== 'human',
  );

  const lead = offering ? `${offering.text}\n\n` : '';
  return {
    text: `${lead}What would you like to do next?`,
    buttons: [
      ...ordered.map((n, i) => action(`next:${n}`, NEXT_LABEL[n], i === 0 ? 'primary' : 'chip')),
      action('next:faq', 'Ask a question', 'chip'),
      action('next:human', NEXT_LABEL.human, 'chip'),
      menuButton(),
    ],
  };
}

// ---------------------------------------------------------------------------
// Events: always read from the EventProvider (never invented), past events are hidden.
// Registration happens on the website; the bot can record interest so the team can follow up.
// ---------------------------------------------------------------------------

export function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

async function eventList(conv: Conversation, deps: Deps): Promise<Reply> {
  const list = await deps.events.listUpcoming(deps.now(), 5);
  const tail: Button[] = [
    link('All events on the website', deps.content.links['events']),
    action('next:human', 'Talk to the team', 'chip'),
    menuButton(),
  ];
  if (list.length === 0) {
    return { text: "I don't see any upcoming events listed right now. The website has the latest.", buttons: tail };
  }
  return {
    text: 'Here are the upcoming Primewise events. Pick one for details.',
    cards: list.map((e) => ({
      title: e.title,
      subtitle: [formatDate(e.date), e.mode].filter(Boolean).join(' · '),
      badge: e.category,
      body: e.summary,
      actionId: `event:${e.id}`,
      ctaLabel: 'View details',
    })),
    buttons: tail,
  };
}

async function selectEvent(conv: Conversation, id: string | undefined, deps: Deps): Promise<Reply> {
  const ev = id ? await deps.events.get(id, deps.now()) : null;
  if (!ev) return toState(conv, 'EVENT_LIST', deps);
  conv.flow = 'event';
  conv.selectedEventId = ev.id;
  conv.state = 'EVENT_LIST';
  return {
    text:
      `${ev.title}\n${formatDate(ev.date)}${ev.mode ? ` · ${ev.mode}` : ''}` +
      `${ev.summary ? `\n\n${ev.summary}` : ''}\n\n` +
      'Registration and any eligibility checks are handled on the event page.',
    buttons: [
      { ...link('Register on the website', ev.url), style: 'primary' },
      action('next:eventinterest', 'Keep me posted', 'chip'),
      action('next:events', 'Other events', 'chip'),
      menuButton(),
    ],
  };
}

async function eventCollect(conv: Conversation, deps: Deps): Promise<Reply> {
  const ev = conv.selectedEventId ? await deps.events.get(conv.selectedEventId, deps.now()) : null;
  if (!ev) return eventList(conv, deps);
  return {
    text: `Leave your details and the team will keep you posted about ${ev.title}.`,
    form: buildForm('event'),
    buttons: [{ ...link('Register on the website', ev.url), style: 'primary' }, menuButton()],
  };
}

// ---------------------------------------------------------------------------
// Membership: compare verified plans, hand off to the official checkout (or an approval form).
// The bot never takes payment and never says a purchase succeeded: the WooCommerce webhook
// (see routes/woocommerce.ts) is what marks a lead as converted.
// ---------------------------------------------------------------------------

const MAX_BULLETS = 5;

function planCard(plan: Plan, recommended: boolean): Card {
  const shown = plan.highlights.slice(0, MAX_BULLETS);
  const extra = plan.highlights.length - shown.length;
  return {
    title: plan.name,
    subtitle: plan.tagline,
    price: plan.priceLabel,
    badge: recommended ? 'Recommended for you' : (plan.badge ?? undefined),
    bullets: extra > 0 ? [...shown, `+ ${extra} more benefits`] : shown,
    actionId: `plan:${plan.id}`,
    ctaLabel: plan.applicationRequired ? `Apply for ${plan.name}` : `Choose ${plan.name}`,
  };
}

function membershipCompare(conv: Conversation, deps: Deps): Reply {
  const { plans, offerings } = deps.content;
  const recId = conv.role ? recommendPlan(conv.role, conv.goal) : undefined;
  const rec = plans.find((p) => p.id === recId);
  const goal = conv.goal ? offerings[conv.goal] : undefined;
  const why =
    rec && goal && conv.role === 'founder' && conv.goal !== 'exploring'
      ? `Since you're interested in ${goal.label.toLowerCase()}, ${rec.name} looks like the best fit. `
      : '';
  return {
    text: `${why}Here are the current Primewise plans. Prices are from the membership page.`,
    cards: plans.map((p) => planCard(p, p.id === recId && why !== '')),
    buttons: [action('next:faq', 'Ask a question', 'chip'), action('next:human', 'Talk to the team', 'chip'), menuButton()],
  };
}

async function selectPlan(conv: Conversation, id: string | undefined, deps: Deps): Promise<Reply> {
  const plan = deps.content.plans.find((p) => p.id === id);
  if (!plan) return render(conv, deps);
  conv.flow = 'membership';
  conv.selectedPlan = plan.id;
  if (plan.applicationRequired) return toState(conv, 'MEMBERSHIP_COLLECT', deps);
  if (plan.checkoutUrl) conv.leadStatus = furthest(conv.leadStatus, 'checkout_started');
  return toState(conv, 'MEMBERSHIP_CHECKOUT', deps);
}

function checkoutReply(conv: Conversation, deps: Deps): Reply {
  const plan = deps.content.plans.find((p) => p.id === conv.selectedPlan);
  if (!plan) return membershipCompare(conv, deps);
  const back: Button[] = [
    action('next:membership', 'Compare plans', 'chip'),
    action('next:human', 'Talk to the team', 'chip'),
    menuButton(),
  ];
  if (plan.checkoutUrl) {
    return {
      text:
        `${plan.name} is ${plan.priceLabel}. I'll take you to the secure checkout on the Primewise website. ` +
        `I never see or store your payment details, and I can't confirm a payment from here.`,
      buttons: [{ ...link(`Go to ${plan.name} checkout`, plan.checkoutUrl), style: 'primary' }, ...back],
    };
  }
  // Free plan: registration happens on the website.
  return {
    text: `${plan.name} is free. Claim your pass on the Primewise website; profiles may be reviewed before sessions to keep them relevant.`,
    buttons: [{ ...link('Claim free pass', deps.content.links['freePass']), style: 'primary' }, ...back],
  };
}

function applicationForm(conv: Conversation, deps: Deps): Reply {
  const plan = deps.content.plans.find((p) => p.id === conv.selectedPlan);
  if (!plan) return membershipCompare(conv, deps);
  return {
    text:
      `${plan.name} (${plan.priceLabel}) is by approval after a profile check. ` +
      'Share a few details and the team will review your application. Approval is not guaranteed, and you are not charged now.',
    form: buildForm('application'),
    buttons: [action('next:membership', 'Compare plans', 'chip'), menuButton()],
  };
}

function meetingCollect(deps: Deps): Reply {
  const { links } = deps.content;
  const buttons: Button[] = [];
  if (links['booking']) buttons.push({ ...link("Let's schedule a meeting", links['booking']), style: 'primary' });
  buttons.push(action('next:human', 'Talk to the team', 'chip'), menuButton());
  return {
    text: links['booking']
      ? 'You can pick a time that suits you directly on the team\'s calendar.'
      : "I can't book a time from here. Please reach the team using the contact options.",
    buttons,
  };
}

function humanHandoff(deps: Deps): Reply {
  const { contact } = deps.content;
  return {
    text:
      "Here's how to reach the Primewise team:\n\n" +
      `Email: ${contact.email}\nPhone: ${contact.phone} (${contact.hours})\n` +
      (contact.whatsapp.length ? `WhatsApp: ${contact.whatsapp.join(' or ')}\n` : '') +
      `Offices: ${contact.offices}`,
    buttons: [
      action('next:message', 'Leave a message', 'primary'),
      link('Email the team', `mailto:${contact.email}`),
      link('Call', `tel:${contact.phone.replace(/[^+\d]/g, '')}`),
      ...contact.whatsapp.map((n) => link('Connect over WhatsApp', `https://wa.me/${n.replace(/\D/g, '')}`)),
      menuButton(),
    ],
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const action = (id: string, label: string, style: Button['style'] = 'chip'): Button => ({
  id,
  label,
  style,
});
export const link = (label: string, url: string | undefined): Button => ({
  id: `link:${label}`,
  label,
  url: url ?? '#',
  style: 'chip',
});
export const menuButton = (): Button => action('menu', 'Main menu', 'chip');

function splitOnce(s: string, sep: string): [string, string | undefined] {
  const i = s.indexOf(sep);
  return i === -1 ? [s, undefined] : [s.slice(0, i), s.slice(i + sep.length)];
}

function isRole(v: string | undefined): v is Role {
  return v === 'founder' || v === 'investor' || v === 'member' || v === 'explorer';
}
