// Minimal .xlsx reader with no dependencies: unzips the file and reads cell values from the sheet XML.
// Handles shared strings, inline strings, numbers and booleans. Dates come back as Excel serial numbers;
// convert them with excelDate(). Works for files named .xls that are really .xlsx (Shift4, Sygma).

import { inflateRawSync } from 'node:zlib';

export type CellValue = string | number | boolean | null;
export interface Sheet { name: string; rows: CellValue[][] }

function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not an .xlsx file (no zip directory found). Old binary .xls is not supported.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt .xlsx file');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files.set(name, method === 8 ? inflateRawSync(raw) : raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const decode = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&amp;/g, '&');

const textOf = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => decode(m[1])).join('');

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf);
  const get = (path: string) => files.get(path)?.toString('utf8').replace(/^\uFEFF/, '');
  const shared = [...(get('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOf(m[1]));
  const rels = new Map([...(get('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)]
    .map((m) => [m[0].match(/Id="([^"]+)"/)?.[1] ?? '', m[0].match(/Target="([^"]+)"/)?.[1] ?? '']));
  const workbook = get('xl/workbook.xml') ?? '';
  return [...workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)].map((m) => {
    const name = decode(m[0].match(/\sname="([^"]*)"/)?.[1] ?? '');
    const target = rels.get(m[0].match(/\sr:id="([^"]+)"/)?.[1] ?? '') ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const xml = get(path) ?? '';
    const rows: CellValue[][] = [];
    for (const r of xml.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const row: CellValue[] = [];
      for (const c of r[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const attrs = c[1];
        const body = c[2] ?? '';
        const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1];
        const type = attrs.match(/t="([^"]+)"/)?.[1];
        const v = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
        let value: CellValue = null;
        if (type === 's' && v !== undefined) value = shared[Number(v)] ?? null;
        else if (type === 'inlineStr') value = textOf(body);
        else if (type === 'str' && v !== undefined) value = decode(v);
        else if (type === 'b' && v !== undefined) value = v === '1';
        else if (v !== undefined) value = Number(v);
        const at = ref ? colIndex(ref) : row.length;
        while (row.length < at) row.push(null);
        row[at] = value;
      }
      rows.push(row);
    }
    return { name, rows };
  });
}

/** Excel serial date (e.g. 46358) or a "MM/DD/YYYY" / "YYYY-MM-DD..." string -> "YYYY-MM-DD". */
export function excelDate(v: CellValue): string {
  if (typeof v === 'number') return new Date(Math.round((v - 25569) * 86_400_000)).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (us) return `${us[3].length === 2 ? `20${us[3]}` : us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  throw new Error(`Not a date: "${s}"`);
}

/** Sheet rows as objects keyed by the header row. Throws if required columns are missing. */
export function sheetRecords(sheet: Sheet, required: string[] = []): Record<string, CellValue>[] {
  const [header = [], ...body] = sheet.rows;
  const names = header.map((h) => String(h ?? '').trim());
  const missing = required.filter((r) => !names.includes(r));
  if (missing.length) throw new Error(`Report layout changed: missing column(s) ${missing.join(', ')}`);
  return body
    .filter((cells) => cells.some((c) => c !== null && String(c).trim() !== ''))
    .map((cells) => Object.fromEntries(names.map((n, i) => [n, typeof cells[i] === 'string' ? (cells[i] as string).trim() : cells[i] ?? null])));
}
