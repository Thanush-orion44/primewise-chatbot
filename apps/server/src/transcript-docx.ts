import {
  BorderStyle,
  Document,
  HeadingLevel,
  PageBreak,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { tidyStoredText } from './transcripts';
import type { Transcript } from './store';

export interface DocxOptions {
  /** Label shown in the header, e.g. "1 Nov 2026 to 4 Nov 2026 (IST)". */
  rangeLabel: string;
  goalLabel: (key: string) => string | undefined;
}

const IST = 'Asia/Kolkata';
const fmtDateTime = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const fmtTime = (iso: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: IST, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(iso));

const chatId = (t: Transcript): string => `${t.id.replace(/-/g, '').slice(0, 8)}${t.segment ? `-${t.segment}` : ''}`;
const FONT = 'Calibri';
const border = { style: BorderStyle.SINGLE, size: 4, color: 'D9D9E3' };
const borders = { top: border, bottom: border, left: border, right: border };

const run = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}): TextRun =>
  new TextRun({ text, font: FONT, size: o.size ?? 20, bold: o.bold, color: o.color });

function cell(text: string, width: number, o: { bold?: boolean; fill?: string } = {}): TableCell {
  const lines = text.split('\n');
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    shading: o.fill ? { type: ShadingType.CLEAR, fill: o.fill, color: 'auto' } : undefined,
    children: lines.map((l) => new Paragraph({ children: [run(l, { bold: o.bold })] })),
  });
}

/** Builds a Word (.docx) file with a summary table and every conversation as a Time / Who / Message table. */
export async function buildTranscriptDocx(transcripts: Transcript[], opts: DocxOptions): Promise<Buffer> {
  const totalMessages = transcripts.reduce((n, t) => n + t.messages.length, 0);
  const children: (Paragraph | Table)[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [run('Riya chat log', { bold: true, size: 44 })] }),
    new Paragraph({ children: [run(`Primewise Founders Club · ${opts.rangeLabel}`, { color: '555566' })] }),
    new Paragraph({ spacing: { after: 240 }, children: [run(`${transcripts.length} conversations · ${totalMessages} messages. Contains personal details: handle in line with the privacy policy.`, { color: '555566' })] }),
  ];

  if (transcripts.length === 0) {
    children.push(new Paragraph({ children: [run('No conversations in this period.')] }));
  } else {
    const W = [500, 2000, 1700, 2300, 800, 2060]; // 9360 total
    const head = ['#', 'Started (IST)', 'Visitor', 'Goal', 'Msgs', 'Reference'];
    children.push(
      new Table({
        width: { size: 9360, type: WidthType.DXA },
        columnWidths: W,
        rows: [
          new TableRow({ tableHeader: true, children: head.map((h, i) => cell(h, W[i]!, { bold: true, fill: 'EEE9FF' })) }),
          ...transcripts.map(
            (t, n) =>
              new TableRow({
                children: [
                  String(n + 1),
                  fmtDateTime(t.startedAt),
                  t.role ?? 'unknown',
                  (t.goal && opts.goalLabel(t.goal)) || '-',
                  String(t.messages.length),
                  t.refs?.length ? t.refs.join('\n') : '-',
                ].map((v, i) => cell(v, W[i]!)),
              }),
          ),
        ],
      }),
    );

    transcripts.forEach((t, n) => {
      children.push(new Paragraph({ children: [new PageBreak()] }));
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [run(`Chat ${n + 1} · ${fmtDateTime(t.startedAt)}`, { bold: true, size: 28 })] }));
      const meta = [`Chat ID ${chatId(t)}`, ...(t.refs?.length ? [`Reference given to visitor: ${t.refs.join(', ')}`] : []), `Visitor type: ${t.role ?? 'unknown'}`, `Goal: ${(t.goal && opts.goalLabel(t.goal)) || '-'}`];
      if (t.leadStatus) meta.push(`Progress: ${t.leadStatus.replace(/_/g, ' ')}`);
      children.push(new Paragraph({ spacing: { after: 160 }, children: [run(meta.join('  ·  '), { color: '555566' })] }));
      const W2 = [1100, 1100, 7160];
      children.push(
        new Table({
          width: { size: 9360, type: WidthType.DXA },
          columnWidths: W2,
          rows: [
            new TableRow({ tableHeader: true, children: ['Time', 'Who', 'Message'].map((h, i) => cell(h, W2[i]!, { bold: true, fill: 'EEE9FF' })) }),
            ...t.messages.map(
              (m) =>
                new TableRow({
                  cantSplit: true,
                  children: [
                    cell(fmtTime(m.at), W2[0]!),
                    cell(m.role === 'user' ? 'Visitor' : 'Riya', W2[1]!, { bold: true, fill: m.role === 'user' ? 'F6F6FA' : undefined }),
                    cell(tidyStoredText(m.text), W2[2]!, { fill: m.role === 'user' ? 'F6F6FA' : undefined }),
                  ],
                }),
            ),
          ],
        }),
      );
    });
  }

  const doc = new Document({
    creator: 'Riya',
    title: 'Riya chat log',
    styles: { default: { document: { run: { font: FONT, size: 20 } } } },
    sections: [
      {
        properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1080, right: 1440, bottom: 1080, left: 1440 } } },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}

