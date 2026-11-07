import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Conversation, LeadStatus } from './types';

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export interface Lead {
  id: string;
  /** Lower-cased. Unique: one lead per email, updated on repeat contact. */
  email: string;
  name: string;
  phone?: string;
  company?: string;
  designation?: string;
  role?: string;
  goal?: string;
  /** Which flow produced it: meeting | handoff | membership | event. */
  source: string;
  status: LeadStatus;
  notes?: string;
  conversationId: string;
  createdAt: string;
  updatedAt: string;
}
export type LeadInput = Omit<Lead, 'id' | 'createdAt' | 'updatedAt'>;

export type ConsentPurpose = 'follow_up' | 'marketing';
export interface Consent {
  id: string;
  conversationId: string;
  email: string;
  purpose: ConsentPurpose;
  /** Version of the wording the visitor saw, so we can prove what they agreed to. */
  textVersion: string;
  grantedAt: string;
}

export interface Ticket {
  id: string;
  conversationId: string;
  email: string;
  name: string;
  /** e.g. payment, account, general */
  reason: string;
  message: string;
  status: 'open' | 'closed';
  createdAt: string;
}

export interface MeetingRequest {
  id: string;
  conversationId: string;
  email: string;
  name: string;
  topic: string;
  message?: string;
  status: 'requested' | 'confirmed' | 'cancelled';
  createdAt: string;
}

export interface EventInterest {
  id: string;
  conversationId: string;
  email: string;
  eventId: string;
  eventTitle: string;
  /** YYYY-MM-DD (IST) */
  eventDate: string;
  createdAt: string;
}

export interface StoredMessage {
  conversationId: string;
  role: 'user' | 'bot';
  text: string;
  at: string;
}

/** One visitor conversation with every message, for the chat log export. */
export interface Transcript {
  id: string;
  startedAt: string;
  role?: string;
  goal?: string;
  leadStatus?: string;
  /** References the visitor was given after submitting forms. */
  refs?: string[];
  /** 2, 3, ... when an older log held several visits under one conversation id; absent for the first. */
  segment?: number;
  messages: StoredMessage[];
}

/**
 * Persistence boundary. Implementations: MemoryStore (tests), FileStore (local dev),
 * SupabaseStore (production). Create-methods generate ids and timestamps.
 */
export type AdminKind = 'leads' | 'tickets' | 'meetings' | 'event_interests';
export interface AdminStats {
  leadsByStatus: Record<string, number>;
  leads: number;
  openTickets: number;
  meetingRequests: number;
  eventInterests: number;
}

export interface Store {
  getConversation(id: string): Promise<Conversation | null>;
  saveConversation(conv: Conversation): Promise<void>;
  appendMessage(msg: StoredMessage): Promise<void>;

  upsertLead(input: LeadInput): Promise<Lead>;
  findLeadByEmail(email: string): Promise<Lead | null>;
  setLeadStatus(email: string, status: LeadStatus): Promise<boolean>;
  recordConsent(c: Omit<Consent, 'id' | 'grantedAt'>): Promise<Consent>;
  createTicket(t: Omit<Ticket, 'id' | 'createdAt' | 'status'>): Promise<Ticket>;
  createMeeting(m: Omit<MeetingRequest, 'id' | 'createdAt' | 'status'>): Promise<MeetingRequest>;
  createEventInterest(e: Omit<EventInterest, 'id' | 'createdAt'>): Promise<EventInterest>;

  /** Every conversation with messages in [from, to), oldest first. `limit` caps the number of messages. */
  listTranscripts(range: { from: string; to: string }, limit?: number): Promise<Transcript[]>;

  /** Newest first. Used by the admin API. */
  adminList(kind: AdminKind, limit: number): Promise<Record<string, unknown>[]>;
  adminStats(): Promise<AdminStats>;
}

// ---------------------------------------------------------------------------
// In-memory (and file-backed) implementation
// ---------------------------------------------------------------------------

interface Snapshot {
  conversations: Conversation[];
  messages: StoredMessage[];
  leads: Lead[];
  consents: Consent[];
  tickets: Ticket[];
  meetings: MeetingRequest[];
  eventInterests?: EventInterest[];
}

const START_MARKERS = new Set(['Opened the chat', '[start]']);
const ROLE_FROM_PRESS: Record<string, string> = {
  "Pressed: I'm a founder": 'founder',
  "Pressed: I'm an investor": 'investor',
  "Pressed: I'm already a member": 'member',
  "Pressed: I'm exploring Primewise": 'explorer',
};

/**
 * Groups logged messages into one Transcript per visit. Every visit has its own conversation id, but
 * older logs reused one id across page reloads, so a conversation is also split wherever the visitor
 * opened the chat again.
 */
export function buildTranscripts(messages: StoredMessage[], convOf: (id: string) => Conversation | undefined): Transcript[] {
  const byConv = new Map<string, StoredMessage[]>();
  for (const m of messages) byConv.set(m.conversationId, [...(byConv.get(m.conversationId) ?? []), m]);
  const out: Transcript[] = [];
  for (const [id, msgs] of byConv) {
    const parts: StoredMessage[][] = [];
    for (const m of msgs) {
      const last = parts.at(-1);
      if (!last || (m.role === 'user' && START_MARKERS.has(m.text) && last.some((x) => !START_MARKERS.has(x.text) && x.role === 'user'))) parts.push([m]);
      else last.push(m);
    }
    const c = convOf(id);
    parts.forEach((part, i) => {
      const single = parts.length === 1;
      const refs = single && c?.refs ? c.refs : [...new Set(part.flatMap((m) => (m.role === 'bot' ? (m.text.match(/PW-[0-9A-F]{8}/g) ?? []) : [])))];
      const role = single ? c?.role : part.map((m) => ROLE_FROM_PRESS[m.text]).find(Boolean);
      out.push({
        id,
        startedAt: i === 0 && c?.createdAt && c.createdAt <= part[0]!.at ? c.createdAt : part[0]!.at,
        role,
        goal: single ? c?.goal : undefined,
        leadStatus: single ? c?.leadStatus : refs.length ? 'captured' : undefined,
        refs: refs.length ? refs : undefined,
        segment: i === 0 ? undefined : i + 1,
        messages: part,
      });
    });
  }
  return out.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

const TTL_MS = 6 * 3600_000;

export class MemoryStore implements Store {
  protected conversations = new Map<string, Conversation>();
  protected messages: StoredMessage[] = [];
  protected leads = new Map<string, Lead>();
  protected consents: Consent[] = [];
  protected tickets: Ticket[] = [];
  protected meetings: MeetingRequest[] = [];
  protected eventInterests: EventInterest[] = [];

  constructor(protected readonly clock: () => Date = () => new Date()) {}

  /** Hook for subclasses that persist. */
  protected changed(): void {}

  async getConversation(id: string): Promise<Conversation | null> {
    return this.conversations.get(id) ?? null;
  }

  async saveConversation(conv: Conversation): Promise<void> {
    this.conversations.set(conv.id, conv);
    this.prune();
    this.changed();
  }

  async appendMessage(msg: StoredMessage): Promise<void> {
    this.messages.push(msg);
    if (this.messages.length > 200_000) this.messages.splice(0, this.messages.length - 200_000);
    this.changed();
  }

  async upsertLead(input: LeadInput): Promise<Lead> {
    const email = input.email.toLowerCase();
    const now = this.clock().toISOString();
    const prev = this.leads.get(email);
    const lead: Lead = prev
      ? {
          ...prev,
          ...stripUndefined(input),
          email,
          // A returning lead keeps the furthest status reached.
          status: furthest(prev.status, input.status),
          updatedAt: now,
        }
      : { ...input, email, id: randomUUID(), createdAt: now, updatedAt: now };
    this.leads.set(email, lead);
    this.changed();
    return lead;
  }

  async findLeadByEmail(email: string): Promise<Lead | null> {
    return this.leads.get(email.toLowerCase()) ?? null;
  }

  async setLeadStatus(email: string, status: LeadStatus): Promise<boolean> {
    const lead = this.leads.get(email.toLowerCase());
    if (!lead) return false;
    this.leads.set(lead.email, { ...lead, status, updatedAt: this.clock().toISOString() });
    this.changed();
    return true;
  }

  async recordConsent(c: Omit<Consent, 'id' | 'grantedAt'>): Promise<Consent> {
    const row: Consent = { ...c, email: c.email.toLowerCase(), id: randomUUID(), grantedAt: this.clock().toISOString() };
    this.consents.push(row);
    this.changed();
    return row;
  }

  async createTicket(t: Omit<Ticket, 'id' | 'createdAt' | 'status'>): Promise<Ticket> {
    const row: Ticket = { ...t, email: t.email.toLowerCase(), id: randomUUID(), status: 'open', createdAt: this.clock().toISOString() };
    this.tickets.push(row);
    this.changed();
    return row;
  }

  async createMeeting(m: Omit<MeetingRequest, 'id' | 'createdAt' | 'status'>): Promise<MeetingRequest> {
    const row: MeetingRequest = { ...m, email: m.email.toLowerCase(), id: randomUUID(), status: 'requested', createdAt: this.clock().toISOString() };
    this.meetings.push(row);
    this.changed();
    return row;
  }

  async createEventInterest(e: Omit<EventInterest, 'id' | 'createdAt'>): Promise<EventInterest> {
    const row: EventInterest = { ...e, email: e.email.toLowerCase(), id: randomUUID(), createdAt: this.clock().toISOString() };
    this.eventInterests.push(row);
    this.changed();
    return row;
  }

  async adminList(kind: AdminKind, limit: number): Promise<Record<string, unknown>[]> {
    const rows: object[] =
      kind === 'leads' ? this.listLeads() : kind === 'tickets' ? this.listTickets() : kind === 'meetings' ? this.listMeetings() : this.listEventInterests();
    return rows.slice(0, limit) as Record<string, unknown>[];
  }

  async listTranscripts(range: { from: string; to: string }, limit = 20_000): Promise<Transcript[]> {
    const inRange = this.messages.filter((m) => m.at >= range.from && m.at < range.to).slice(0, limit);
    return buildTranscripts(inRange, (id) => this.conversations.get(id));
  }

  async adminStats(): Promise<AdminStats> {
    const leadsByStatus: Record<string, number> = {};
    for (const l of this.leads.values()) leadsByStatus[l.status] = (leadsByStatus[l.status] ?? 0) + 1;
    return {
      leadsByStatus,
      leads: this.leads.size,
      openTickets: this.tickets.filter((t) => t.status === 'open').length,
      meetingRequests: this.meetings.length,
      eventInterests: this.eventInterests.length,
    };
  }

  // Read access used by the admin API and tests.
  listEventInterests(): EventInterest[] {
    return [...this.eventInterests].reverse();
  }
  listLeads(): Lead[] {
    return [...this.leads.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  listConsents(): Consent[] {
    return [...this.consents];
  }
  listTickets(): Ticket[] {
    return [...this.tickets].reverse();
  }
  listMeetings(): MeetingRequest[] {
    return [...this.meetings].reverse();
  }
  listMessages(conversationId: string): StoredMessage[] {
    return this.messages.filter((m) => m.conversationId === conversationId);
  }

  protected snapshot(): Snapshot {
    return {
      conversations: [...this.conversations.values()],
      messages: this.messages,
      leads: [...this.leads.values()],
      consents: this.consents,
      tickets: this.tickets,
      meetings: this.meetings,
      eventInterests: this.eventInterests,
    };
  }

  protected restore(s: Partial<Snapshot>): void {
    this.conversations = new Map((s.conversations ?? []).map((c) => [c.id, c]));
    this.messages = s.messages ?? [];
    this.leads = new Map((s.leads ?? []).map((l) => [l.email, l]));
    this.consents = s.consents ?? [];
    this.tickets = s.tickets ?? [];
    this.meetings = s.meetings ?? [];
    this.eventInterests = s.eventInterests ?? [];
  }

  private prune(): void {
    if (this.conversations.size < 500) return;
    const cutoff = this.clock().getTime() - TTL_MS;
    for (const [id, c] of this.conversations) {
      if (Date.parse(c.updatedAt) < cutoff) this.conversations.delete(id);
    }
  }
}

/** JSON-file persistence for local development. Not for production: single process, whole-file rewrites. */
export class FileStore extends MemoryStore {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly file: string,
    clock?: () => Date,
  ) {
    super(clock);
    try {
      this.restore(JSON.parse(readFileSync(file, 'utf8')) as Partial<Snapshot>);
    } catch {
      /* first run */
    }
  }

  protected override changed(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 200);
    this.timer.unref();
  }

  flush(): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.snapshot()), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}

const ORDER: LeadStatus[] = ['new', 'qualifying', 'captured', 'checkout_started', 'converted'];
export const furthest = (a: LeadStatus, b: LeadStatus): LeadStatus =>
  ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b;

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
