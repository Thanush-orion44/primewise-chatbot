import type { Conversation, LeadStatus } from './types';
import {
  furthest,
  type AdminKind,
  type AdminStats,
  type Consent,
  type EventInterest,
  type Lead,
  type LeadInput,
  type MeetingRequest,
  type Store,
  type StoredMessage,
  type Transcript,
  type Ticket,
} from './store';

/**
 * Supabase (PostgREST) store. Uses the service-role key, so it must only ever run on the server.
 * Tables are created by supabase/migrations/*.sql, with RLS enabled and no policies, which makes
 * them unreachable from the browser even if the anon key leaks.
 */
export class SupabaseStore implements Store {
  constructor(
    private readonly url: string,
    private readonly serviceKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private async rest<T>(
    table: string,
    opts: { method?: string; query?: string; body?: unknown; prefer?: string } = {},
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.url.replace(/\/+$/, '')}/rest/v1/${table}${opts.query ? `?${opts.query}` : ''}`, {
      method: opts.method ?? 'GET',
      headers: {
        apikey: this.serviceKey,
        authorization: `Bearer ${this.serviceKey}`,
        'content-type': 'application/json',
        ...(opts.prefer ? { prefer: opts.prefer } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Supabase ${table} ${opts.method ?? 'GET'} -> HTTP ${res.status}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  async getConversation(id: string): Promise<Conversation | null> {
    const rows = await this.rest<{ data: Conversation }[]>('conversations', {
      query: `id=eq.${encodeURIComponent(id)}&select=data&limit=1`,
    });
    return rows[0]?.data ?? null;
  }

  async saveConversation(conv: Conversation): Promise<void> {
    await this.rest('conversations', {
      method: 'POST',
      query: 'on_conflict=id',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: { id: conv.id, state: conv.state, data: conv, updated_at: conv.updatedAt },
    });
  }

  async appendMessage(m: StoredMessage): Promise<void> {
    await this.rest('messages', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { conversation_id: m.conversationId, role: m.role, text: m.text, created_at: m.at },
    });
  }

  async upsertLead(input: LeadInput): Promise<Lead> {
    const email = input.email.toLowerCase();
    const prev = await this.findLeadByEmail(email);
    const now = this.clock().toISOString();
    const defined = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Partial<LeadInput>;
    const row = {
      ...(prev ?? {}),
      ...defined,
      email,
      status: prev ? furthest(prev.status, input.status) : input.status,
      updatedAt: now,
      createdAt: prev?.createdAt ?? now,
    };
    const out = await this.rest<Record<string, unknown>[]>('leads', {
      method: 'POST',
      query: 'on_conflict=email',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: leadToRow(row as Lead),
    });
    return rowToLead(out[0] as Record<string, unknown>);
  }

  async findLeadByEmail(email: string): Promise<Lead | null> {
    const rows = await this.rest<Record<string, unknown>[]>('leads', {
      query: `email=eq.${encodeURIComponent(email.toLowerCase())}&select=*&limit=1`,
    });
    return rows[0] ? rowToLead(rows[0]) : null;
  }

  async setLeadStatus(email: string, status: LeadStatus): Promise<boolean> {
    const rows = await this.rest<unknown[]>('leads', {
      method: 'PATCH',
      query: `email=eq.${encodeURIComponent(email.toLowerCase())}`,
      prefer: 'return=representation',
      body: { status, updated_at: this.clock().toISOString() },
    });
    return rows.length > 0;
  }

  async recordConsent(c: Omit<Consent, 'id' | 'grantedAt'>): Promise<Consent> {
    const [row] = await this.rest<Record<string, string>[]>('consents', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        conversation_id: c.conversationId,
        email: c.email.toLowerCase(),
        purpose: c.purpose,
        text_version: c.textVersion,
      },
    });
    return {
      id: row!['id']!,
      conversationId: c.conversationId,
      email: c.email.toLowerCase(),
      purpose: c.purpose,
      textVersion: c.textVersion,
      grantedAt: row!['granted_at']!,
    };
  }

  async createTicket(t: Omit<Ticket, 'id' | 'createdAt' | 'status'>): Promise<Ticket> {
    const [row] = await this.rest<Record<string, string>[]>('support_tickets', {
      method: 'POST',
      prefer: 'return=representation',
      body: { conversation_id: t.conversationId, email: t.email.toLowerCase(), name: t.name, reason: t.reason, message: t.message },
    });
    return { ...t, email: t.email.toLowerCase(), id: row!['id']!, status: 'open', createdAt: row!['created_at']! };
  }

  async createMeeting(m: Omit<MeetingRequest, 'id' | 'createdAt' | 'status'>): Promise<MeetingRequest> {
    const [row] = await this.rest<Record<string, string>[]>('meeting_requests', {
      method: 'POST',
      prefer: 'return=representation',
      body: { conversation_id: m.conversationId, email: m.email.toLowerCase(), name: m.name, topic: m.topic, message: m.message ?? null },
    });
    return { ...m, email: m.email.toLowerCase(), id: row!['id']!, status: 'requested', createdAt: row!['created_at']! };
  }

  async createEventInterest(e: Omit<EventInterest, 'id' | 'createdAt'>): Promise<EventInterest> {
    const [row] = await this.rest<Record<string, string>[]>('event_interests', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        conversation_id: e.conversationId,
        email: e.email.toLowerCase(),
        event_id: e.eventId,
        event_title: e.eventTitle,
        event_date: e.eventDate,
      },
    });
    return { ...e, email: e.email.toLowerCase(), id: row!['id']!, createdAt: row!['created_at']! };
  }

  async adminList(kind: AdminKind, limit: number): Promise<Record<string, unknown>[]> {
    const table = { leads: 'leads', tickets: 'support_tickets', meetings: 'meeting_requests', event_interests: 'event_interests' }[kind];
    const order = kind === 'leads' ? 'updated_at.desc' : 'created_at.desc';
    return this.rest<Record<string, unknown>[]>(table, { query: `select=*&order=${order}&limit=${Math.min(Math.max(limit, 1), 1000)}` });
  }

  async listTranscripts(range: { from: string; to: string }, limit = 20_000): Promise<Transcript[]> {
    const rows = await this.rest<{ conversation_id: string; role: 'user' | 'bot'; text: string; created_at: string }[]>('messages', {
      query: `select=conversation_id,role,text,created_at&created_at=gte.${encodeURIComponent(range.from)}&created_at=lt.${encodeURIComponent(range.to)}&order=created_at.asc&limit=${Math.min(Math.max(limit, 1), 50_000)}`,
    });
    const byConv = new Map<string, StoredMessage[]>();
    for (const r of rows) {
      const m: StoredMessage = { conversationId: r.conversation_id, role: r.role, text: r.text, at: r.created_at };
      byConv.set(r.conversation_id, [...(byConv.get(r.conversation_id) ?? []), m]);
    }
    const ids = [...byConv.keys()];
    const meta = new Map<string, Conversation>();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50).join(',');
      const convs = await this.rest<{ id: string; data: Conversation }[]>('conversations', { query: `select=id,data&id=in.(${chunk})` });
      for (const c of convs) meta.set(c.id, c.data);
    }
    return ids
      .map((id) => {
        const messages = byConv.get(id)!;
        const c = meta.get(id);
        return { id, startedAt: c?.createdAt ?? messages[0]!.at, role: c?.role, goal: c?.goal, leadStatus: c?.leadStatus, refs: c?.refs, messages };
      })
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  async adminStats(): Promise<AdminStats> {
    const [leads, tickets, meetings, interests] = await Promise.all([
      this.rest<{ status: string }[]>('leads', { query: 'select=status&limit=100000' }),
      this.rest<{ status: string }[]>('support_tickets', { query: 'select=status&limit=100000' }),
      this.rest<unknown[]>('meeting_requests', { query: 'select=id&limit=100000' }),
      this.rest<unknown[]>('event_interests', { query: 'select=id&limit=100000' }),
    ]);
    const leadsByStatus: Record<string, number> = {};
    for (const l of leads) leadsByStatus[l.status] = (leadsByStatus[l.status] ?? 0) + 1;
    return {
      leadsByStatus,
      leads: leads.length,
      openTickets: tickets.filter((t) => t.status === 'open').length,
      meetingRequests: meetings.length,
      eventInterests: interests.length,
    };
  }
}

function leadToRow(l: Lead): Record<string, unknown> {
  return {
    email: l.email,
    name: l.name,
    phone: l.phone ?? null,
    company: l.company ?? null,
    designation: l.designation ?? null,
    role: l.role ?? null,
    goal: l.goal ?? null,
    source: l.source,
    status: l.status,
    notes: l.notes ?? null,
    conversation_id: l.conversationId,
    created_at: l.createdAt,
    updated_at: l.updatedAt,
  };
}

function rowToLead(r: Record<string, unknown>): Lead {
  const opt = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : undefined);
  return {
    id: String(r['id']),
    email: String(r['email']),
    name: String(r['name']),
    phone: opt('phone'),
    company: opt('company'),
    designation: opt('designation'),
    role: opt('role'),
    goal: opt('goal'),
    source: String(r['source']),
    status: r['status'] as LeadStatus,
    notes: opt('notes'),
    conversationId: String(r['conversation_id']),
    createdAt: String(r['created_at']),
    updatedAt: String(r['updated_at']),
  };
}
