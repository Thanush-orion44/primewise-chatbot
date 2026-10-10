import { ApiError, sendInput, type ChatResponse } from './api';
import { h, icon, ICONS, readableOn, safeUrl } from './dom';
import { CSS } from './styles';
import type { Button, Card, Form, FormField, Reply, UserInput } from '../../server/src/types';

export interface WidgetConfig {
  apiUrl: string;
  primaryColor?: string;
  position?: 'right' | 'left';
  title?: string;
  /** Open automatically after N ms (0/undefined = never). */
  autoOpenMs?: number;
}

declare global {
  interface Window {
    PrimewiseChatbotConfig?: Partial<WidgetConfig>;
    PrimewiseChatbot?: { open(): void; close(): void };
  }
}

const SESSION_KEY = 'pf-chatbot-session';

function readConfig(): WidgetConfig | null {
  const script = document.currentScript as HTMLScriptElement | null;
  const d = script?.dataset ?? {};
  const w = window.PrimewiseChatbotConfig ?? {};
  const apiUrl = w.apiUrl ?? d['apiUrl'];
  if (!apiUrl) {
    console.error('[Primewise chatbot] apiUrl is not configured; widget not started.');
    return null;
  }
  const color = w.primaryColor ?? d['primaryColor'];
  return {
    apiUrl,
    primaryColor: color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#5b3df5',
    position: (w.position ?? d['position']) === 'left' ? 'left' : 'right',
    title: w.title ?? d['title'] ?? 'Primewise Assistant',
    autoOpenMs: Number(w.autoOpenMs ?? d['autoOpenMs'] ?? 0) || 0,
  };
}

function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function mount(cfg: WidgetConfig): void {
  const host = h('div', { id: 'primewise-chatbot-host' });
  const root = host.attachShadow({ mode: 'open' });
  const wrap = h('div', { class: `pf ${cfg.position}` });
  wrap.style.setProperty('--pf-primary', cfg.primaryColor!);
  wrap.style.setProperty('--pf-on-primary', readableOn(cfg.primaryColor!));

  let conversationId: string | undefined = storage()?.getItem(SESSION_KEY) ?? undefined;
  let started = false;
  let busy = false;
  let lastTurn: HTMLElement | null = null;
  let lastForm: HTMLElement | null = null;
  let uid = 0;

  const log = h('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const input = h('input', {
    type: 'text',
    placeholder: 'Type your question…',
    maxlength: 1000,
    'aria-label': 'Message',
    autocomplete: 'off',
  });
  const sendBtn = h('button', { class: 'send', type: 'submit', 'aria-label': 'Send message' }, icon(ICONS.send, 18));
  const closeBtn = h('button', { class: 'x', type: 'button', 'aria-label': 'Close chat' }, icon(ICONS.close, 20));
  const panel = h(
    'section',
    { class: 'panel', role: 'dialog', 'aria-label': cfg.title! },
    h(
      'div',
      { class: 'head' },
      h('div', { class: 't' }, h('b', {}, cfg.title!), h('small', {}, 'Automated assistant · replies instantly')),
      closeBtn,
    ),
    log,
    h(
      'form',
      { class: 'foot', onsubmit: (e: Event) => { e.preventDefault(); onText(); } },
      input,
      sendBtn,
    ),
    h('div', { class: 'fine' }, 'AI-assisted. Confirm prices and dates on thepfclub.com.'),
  );
  const launcher = h('button', { class: 'launcher', type: 'button', 'aria-label': 'Open chat', 'aria-expanded': 'false' }, icon(ICONS.chat, 26));
  root.append(h('style', {}, CSS), wrap);
  wrap.append(panel, launcher);
  document.body.append(host);

  const scroll = () => { log.scrollTop = log.scrollHeight; };

  function open(): void {
    panel.classList.add('open');
    launcher.setAttribute('aria-expanded', 'true');
    launcher.style.display = 'none';
    if (!started) {
      started = true;
      void dispatch({ type: 'start' });
    }
    input.focus();
  }
  function close(): void {
    panel.classList.remove('open');
    launcher.style.display = '';
    launcher.setAttribute('aria-expanded', 'false');
    launcher.focus();
  }
  launcher.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  panel.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') close(); });
  window.PrimewiseChatbot = { open, close };

  function bubble(text: string, who: 'bot' | 'me'): HTMLElement {
    const el = h('div', { class: `msg ${who}` }, text);
    log.append(el);
    scroll();
    return el;
  }

  function setBusy(v: boolean): void {
    busy = v;
    sendBtn.disabled = v;
  }

  function onText(): void {
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    bubble(text, 'me');
    void dispatch({ type: 'text', text });
  }

  async function dispatch(userInput: UserInput): Promise<void> {
    if (busy) return;
    setBusy(true);
    lastTurn?.classList.add('used');
    const typing = h('div', { class: 'msg bot', 'aria-label': 'Assistant is typing' }, h('span', { class: 'dots' }, h('i'), h('i'), h('i')));
    log.append(typing);
    scroll();
    try {
      const res: ChatResponse = await sendInput(cfg.apiUrl, conversationId, userInput);
      conversationId = res.conversationId;
      try { storage()?.setItem(SESSION_KEY, conversationId); } catch { /* storage may be blocked */ }
      typing.remove();
      renderReply(res.reply);
    } catch (e) {
      typing.remove();
      const rate = e instanceof ApiError && e.status === 429;
      lastTurn = null;
      const turn = h('div', { class: 'turn' }, h('div', { class: 'msg bot' }, rate
        ? "You're sending messages quickly. Please wait a moment and try again."
        : "Sorry, I can't reach the server right now. Please try again, or email business@thepfclub.com."));
      turn.append(h('div', { class: 'btns' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { turn.remove(); void dispatch(userInput); } }, 'Try again')));
      log.append(turn);
      scroll();
    } finally {
      setBusy(false);
    }
  }

  function renderReply(reply: Reply): void {
    const turn = h('div', { class: 'turn' });
    // A re-sent form (validation errors) replaces the old one, so there is only ever one live copy.
    if (reply.form && lastForm?.dataset['formId'] === reply.form.id) lastForm.remove();
    lastForm = null;
    if (reply.text) turn.append(h('div', { class: 'msg bot' }, reply.text));
    for (const c of reply.cards ?? []) turn.append(renderCard(c));
    if (reply.form) {
      lastForm = renderForm(reply.form);
      turn.append(lastForm);
    }
    if (reply.buttons?.length) turn.append(h('div', { class: 'btns' }, ...reply.buttons.map(renderButton)));
    log.append(turn);
    lastTurn = turn;
    scroll();
    const focusable = turn.querySelector<HTMLElement>('input,select,textarea,button,a');
    if (reply.form) focusable?.focus();
  }

  function renderButton(b: Button): HTMLElement {
    const cls = `btn ${b.style === 'primary' ? 'primary' : ''}`;
    if (b.url) {
      const href = safeUrl(b.url);
      return h('a', { class: cls, href: href ?? '#', target: href?.startsWith('http') ? '_blank' : undefined, rel: 'noopener noreferrer' }, b.label);
    }
    return h('button', { class: cls, type: 'button', onclick: () => { bubble(b.label, 'me'); void dispatch({ type: 'action', id: b.id }); } }, b.label);
  }

  function renderCard(c: Card): HTMLElement {
    const el = h('div', { class: 'card' });
    if (c.badge) el.append(h('span', { class: 'badge' }, c.badge));
    el.append(h('h4', {}, c.title));
    if (c.price) el.append(h('div', { class: 'price' }, c.price));
    if (c.subtitle) el.append(h('div', { class: 'sub' }, c.subtitle));
    if (c.body) el.append(h('div', {}, c.body));
    if (c.bullets?.length) el.append(h('ul', {}, ...c.bullets.map((b) => h('li', {}, b))));
    if (c.actionId || c.url) {
      const label = c.ctaLabel ?? 'Select';
      el.append(
        renderButton({ id: c.actionId ?? `link:${c.title}`, label, url: c.url, style: 'primary' }),
      );
    }
    return el;
  }

  function renderForm(f: Form): HTMLElement {
    const form = h('form', { class: 'f', novalidate: true, 'data-form-id': f.id });
    const instance = ++uid;
    form.append(h('h4', {}, f.title));
    const fieldEls: Record<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> = {};
    for (const field of f.fields) form.append(renderField(field, f, fieldEls, instance));
    // Honeypot: invisible to people and screen readers, tempting to naive bots.
    const hp = h('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off' });
    form.append(h('div', { class: 'hp', 'aria-hidden': 'true' }, h('label', {}, 'Leave this empty', hp)));
    if (f.notice) form.append(h('div', { class: 'notice' }, f.notice));
    form.append(h('button', { class: 'btn primary', type: 'submit' }, f.submitLabel));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (busy) return;
      const values: Record<string, string | boolean> = {};
      for (const field of f.fields) {
        const el = fieldEls[field.name];
        if (!el) continue;
        values[field.name] = field.type === 'checkbox' ? (el as HTMLInputElement).checked : el.value.trim();
      }
      values['website'] = hp.value;
      bubble('Submitted details', 'me');
      void dispatch({ type: 'form', formId: f.id, values });
    });
    return form;
  }

  function renderField(
    field: FormField,
    f: Form,
    registry: Record<string, HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
    instance: number,
  ): HTMLElement {
    const id = `pf-${f.id}-${instance}-${field.name}`;
    const err = f.errors?.[field.name];
    const pre = f.values?.[field.name];
    const common = { id, name: field.name, 'aria-invalid': err ? 'true' : undefined, 'aria-describedby': err ? `${id}-e` : undefined };
    let el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (field.type === 'textarea') {
      const t = h('textarea', { ...common, rows: 3, maxlength: field.maxLength ?? 1000, placeholder: field.placeholder });
      t.value = typeof pre === 'string' ? pre : '';
      el = t;
    } else if (field.type === 'select') {
      const s = h('select', common, ...(field.options ?? []).map((o) => h('option', { value: o.value }, o.label)));
      if (typeof pre === 'string') s.value = pre;
      el = s;
    } else if (field.type === 'checkbox') {
      const c = h('input', { ...common, type: 'checkbox' });
      c.checked = pre === true;
      el = c;
    } else {
      const i = h('input', { ...common, type: field.type, maxlength: field.maxLength ?? 200, placeholder: field.placeholder, autocomplete: field.type === 'email' ? 'email' : field.type === 'tel' ? 'tel' : 'off' });
      i.value = typeof pre === 'string' ? pre : '';
      el = i;
    }
    registry[field.name] = el;
    const label = `${field.label}${field.required ? ' *' : ''}`;
    const errEl = err ? h('span', { class: 'err', id: `${id}-e`, role: 'alert' }, err) : null;
    if (field.type === 'checkbox') return h('div', {}, h('label', { class: 'chk', for: id }, el, label), errEl);
    return h('div', {}, h('label', { for: id }, label, el), errEl);
  }

  if (cfg.autoOpenMs) setTimeout(() => { if (!started) open(); }, cfg.autoOpenMs);
}

const cfg = readConfig();
if (cfg) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mount(cfg));
  else mount(cfg);
}
