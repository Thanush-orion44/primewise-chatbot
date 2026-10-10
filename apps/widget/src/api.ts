import type { Reply, UserInput } from '../../server/src/types';

export interface ChatResponse {
  conversationId: string;
  state: string;
  reply: Reply;
  restarted: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function sendInput(
  apiUrl: string,
  conversationId: string | undefined,
  input: UserInput,
): Promise<ChatResponse> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId, input }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
    return (await res.json()) as ChatResponse;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError('network', 0);
  } finally {
    clearTimeout(timer);
  }
}
