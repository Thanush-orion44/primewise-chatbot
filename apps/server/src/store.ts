import type { Conversation } from './types';

/**
 * Persistence boundary. Phase 1 only needs conversation state; later phases add
 * leads, consents, tickets and so on (see store implementations).
 */
export interface Store {
  getConversation(id: string): Promise<Conversation | null>;
  saveConversation(conv: Conversation): Promise<void>;
}

const TTL_MS = 6 * 3600_000;

/** In-memory store with a TTL. Fine for local dev and tests; use Supabase in production. */
export class MemoryStore implements Store {
  protected conversations = new Map<string, Conversation>();

  async getConversation(id: string): Promise<Conversation | null> {
    return this.conversations.get(id) ?? null;
  }

  async saveConversation(conv: Conversation): Promise<void> {
    this.conversations.set(conv.id, conv);
    this.prune();
  }

  private prune(): void {
    if (this.conversations.size < 500) return;
    const cutoff = Date.now() - TTL_MS;
    for (const [id, c] of this.conversations) {
      if (Date.parse(c.updatedAt) < cutoff) this.conversations.delete(id);
    }
  }
}
