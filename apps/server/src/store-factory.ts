import type { Config } from './config';
import { FileStore, MemoryStore, type Store } from './store';
import { SupabaseStore } from './supabase-store';

/** Picks the store from config: Supabase when credentials are set, otherwise a local file (dev only). */
export function createStore(config: Config): Store {
  const kind = config.STORE ?? (config.SUPABASE_URL && config.SUPABASE_SERVICE_KEY ? 'supabase' : 'file');
  if (kind === 'supabase' && !(config.SUPABASE_URL && config.SUPABASE_SERVICE_KEY)) {
    throw new Error('STORE=supabase needs SUPABASE_URL and SUPABASE_SERVICE_KEY');
  }
  if (config.NODE_ENV === 'production' && kind !== 'supabase') {
    console.warn(`WARNING: production is using the "${kind}" store. Chats and leads will not survive redeploys; configure Supabase.`);
  }
  if (kind === 'supabase') return new SupabaseStore(config.SUPABASE_URL!, config.SUPABASE_SERVICE_KEY!);
  return kind === 'file' ? new FileStore(config.DATA_FILE) : new MemoryStore();
}
