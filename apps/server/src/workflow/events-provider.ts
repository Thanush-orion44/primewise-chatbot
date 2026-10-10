import type { ChatEvent } from '../types';
import type { EventProvider } from './deps';

/** Today's date in IST as YYYY-MM-DD. Events are date-only, so compare as strings. */
export function todayIST(now: Date): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/** Serves events from knowledge/events.json and hides past ones. Swap for a WordPress-backed provider in Phase 5. */
export class StaticEventProvider implements EventProvider {
  constructor(private readonly events: ChatEvent[]) {}

  async listUpcoming(now: Date, limit = 5): Promise<ChatEvent[]> {
    const today = todayIST(now);
    return this.events
      .filter((e) => e.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, limit);
  }

  async get(id: string, now: Date): Promise<ChatEvent | null> {
    const today = todayIST(now);
    return this.events.find((e) => e.id === id && e.date >= today) ?? null;
  }
}
