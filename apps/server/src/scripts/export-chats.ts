import { writeFile } from 'node:fs/promises';
import { loadConfig } from '../config';
import { loadContent } from '../content';
import { createStore } from '../store-factory';
import { buildTranscriptDocx } from '../transcript-docx';
import { parseRange } from '../transcript-range';

/**
 * Exports every chat in a date range to a Word file.
 *   npm run export:chats                       last 7 days
 *   npm run export:chats -- 2026-11-01 2026-11-04
 *   npm run export:chats -- 2026-11-01 2026-11-04 my-file.docx
 * Dates are IST, both inclusive. Reads the same store as the server (file or Supabase, per .env).
 */
const [from, to, outArg] = process.argv.slice(2);
const config = loadConfig();
const content = loadContent(config.KNOWLEDGE_DIR);
const range = parseRange({ from, to }, new Date());
if (!range) {
  console.error('Usage: npm run export:chats -- [from YYYY-MM-DD] [to YYYY-MM-DD] [file.docx]  (max 92 days)');
  process.exit(1);
}
const list = await createStore(config).listTranscripts(range);
const buf = await buildTranscriptDocx(list, { rangeLabel: range.label, goalLabel: (k) => content.offerings[k]?.label });
const out = outArg ?? `riya-chats-${range.fromDay}_to_${range.toDay}.docx`;
await writeFile(out, buf);
console.log(`Wrote ${out}: ${list.length} conversations, ${list.reduce((n, t) => n + t.messages.length, 0)} messages.`);
