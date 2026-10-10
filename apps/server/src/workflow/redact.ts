/**
 * Visitors sometimes type contact details into the free-text box. Transcripts are stored for
 * analytics, so mask those before saving. Real contact details only enter the database through
 * forms, with consent.
 */
export function redactPii(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/(?<![\w])\+?\d[\d\s().-]{6,}\d(?![\w])/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[phone]' : m));
}
