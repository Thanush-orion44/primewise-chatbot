import { createHmac } from 'node:crypto';

export type NotifyEvent =
  | { type: 'meeting_request'; reference: string; name: string; email: string; topic: string; message?: string }
  | { type: 'support_ticket'; reference: string; name: string; email: string; reason: string; message: string }
  | { type: 'membership_application'; reference: string; name: string; email: string; plan: string; company?: string }
  | { type: 'event_interest'; reference: string; name: string; email: string; eventTitle: string; eventDate: string }
  | { type: 'payment_confirmed'; email: string; plan?: string; orderId: string };

/** Tells the Primewise team something needs attention. Must never throw into the chat flow. */
export interface Notifier {
  notify(event: NotifyEvent): Promise<void>;
}

export class LogNotifier implements Notifier {
  constructor(private readonly log: (msg: string) => void = (m) => console.log(m)) {}
  async notify(event: NotifyEvent): Promise<void> {
    // Log the event type and reference only; never write personal details to logs.
    this.log(`[notify] ${event.type}${'reference' in event ? ` ${event.reference}` : ''}`);
  }
}

/**
 * POSTs the event as JSON to a webhook (Slack workflow, Zapier, Make, n8n, CRM intake...).
 * If a secret is set, the body is signed: header x-pf-signature = hex HMAC-SHA256(secret, body).
 */
export class WebhookNotifier implements Notifier {
  constructor(
    private readonly url: string,
    private readonly secret?: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async notify(event: NotifyEvent): Promise<void> {
    const body = JSON.stringify({ ...event, sentAt: new Date().toISOString() });
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.secret) headers['x-pf-signature'] = createHmac('sha256', this.secret).update(body).digest('hex');
    const res = await this.fetchImpl(this.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Webhook HTTP ${res.status}`);
  }
}

export class CompositeNotifier implements Notifier {
  constructor(
    private readonly all: Notifier[],
    private readonly onError: (e: unknown) => void = () => {},
  ) {}
  async notify(event: NotifyEvent): Promise<void> {
    await Promise.all(this.all.map((n) => n.notify(event).catch(this.onError)));
  }
}
