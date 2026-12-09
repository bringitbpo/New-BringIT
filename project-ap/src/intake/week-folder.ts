// Reads one week's folder of reports (as Fahad sends them), parses every file it recognizes,
// cross-checks file names against contents, and runs the third-party and card deposit checks.
// File names start with the store code: BT_DD_SALES_REPORT 1-DEC.csv, TB_SHIFT4_DEPOSIT_REPORT 2-5 DEC.xls ...

import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { type ISODate, eachDay, inRange, shortDate } from '../dates.ts';
import { type Cents, sumCents } from '../money.ts';
import type { Flag, Severity } from '../flags.ts';
import { STORES } from '../config/stores.ts';
import { pdfLines } from '../ingest/pdf.ts';
import { parseDoorDash } from '../parsers/doordash.ts';
import { parseUberEats } from '../parsers/ubereats.ts';
import { parseGrubhub } from '../parsers/grubhub.ts';
import { parseShift4, type CardDeposit } from '../parsers/shift4.ts';
import { parseSygma, type VendorInvoice } from '../parsers/sygma.ts';
import { parsePfg } from '../parsers/pfg.ts';
import { parseFocusNetSales, type FocusSales } from '../parsers/focus.ts';
import type { PlatformDay } from '../parsers/types.ts';
import { parseFocusDaily, type FocusDaily } from '../parsers/focus-daily.ts';
import { parseToastSummary, type ToastSummary } from '../parsers/toast-summary.ts';
import { checkFocusDaily, checkToastSummary, focusFoodPaidOutCents } from '../pos-checks.ts';
import { checkThirdParty, type PlatformTotal } from '../third-party.ts';
import { checkCardDeposits, checkCardVsPos } from '../card-deposits.ts';
import { checkDailyChannels, dayList, type ChannelDay, type ChannelGrid } from '../daily-channels.ts';

export type FileKind = 'doordash' | 'ubereats' | 'grubhub' | 'shift4' | 'sygma' | 'pfg' | 'focus' | 'focusDaily' | 'toast';

const PATTERNS: [FileKind, RegExp][] = [
  ['doordash', /^([A-Z]{2})_DD_SALES_REPORT/i],
  ['ubereats', /^([A-Z]{2})_UE_SALES_REPORT/i],
  ['grubhub', /^([A-Z]{2})_GH_SALES_REPORT/i],
  ['shift4', /^([A-Z]{2})_SHIFT4_DEPOSIT_REPORT/i],
  ['sygma', /^([A-Z]{2})_SYGMA_Food_Cost/i],
  ['pfg', /^([A-Z]{2})_PFG_Food_Cost/i],
  ['focus', /Net_Sales_By_Concept/i],
  ['focusDaily', /(?:^|[-_ ])FOCUS_([A-Z]{2})_.*daily/i],
  ['toast', /(?:^|[-_ ])Toast_([A-Z]{2})_SalesSummary/i],
];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function classify(name: string): { kind: FileKind; store?: string } | undefined {
  for (const [kind, re] of PATTERNS) {
    const m = name.match(re);
    if (m) return { kind, store: kind === 'focus' ? undefined : m[1].toUpperCase() };
  }
  return undefined;
}

/** "BT_DD_SALES_REPORT 1-DEC.csv" -> "2026-12-01", using the week's year. */
export function fileDate(name: string, from: ISODate): ISODate | undefined {
  const m = name.match(/[ _](\d{1,2})-([A-Z]{3})\b/i);
  const month = m ? MONTHS.indexOf(m[2].toUpperCase()) + 1 : 0;
  if (!m || month === 0) return undefined;
  const year = Number(from.slice(0, 4)) + (month === 1 && from.slice(5, 7) === '12' ? 1 : 0);
  return `${year}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await listFiles(p));
    else out.push(p);
  }
  return out.sort();
}

export interface StoreWeekData {
  store: string;
  name: string;
  brands: ('CSC' | 'WP')[];
  focusCents?: Cents;
  focusLastYearCents?: Cents;
  sygmaCents: Cents;
  sygmaInvoices: string[];
  pfgCents: Cents;
  pfgInvoices: string[];
  cardDepositedCents: Cents;
  cardBatches: number;
  platforms: PlatformTotal[];
  channels: ChannelGrid;
  /** Focus Daily Sales Report covering exactly this period (preferred source of Focus net sales). */
  focusDaily?: FocusDaily;
  /** Toast Sales Summary covering exactly this period. */
  toast?: ToastSummary;
  /** Food paid-outs (Groceries, Pickup Cash) from the Focus daily report. */
  foodPaidOutCents?: Cents;
}

export interface WeekIntake {
  from: ISODate;
  to: ISODate;
  filesRead: { file: string; kind: FileKind; store?: string }[];
  stores: StoreWeekData[];
  flags: Flag[];
}

const ORDER: Record<Severity, number> = { urgent: 0, important: 1, info: 2 };

export async function readWeekFolder(dir: string, from: ISODate, to: ISODate): Promise<WeekIntake> {
  const flags: Flag[] = [];
  const filesRead: WeekIntake['filesRead'] = [];
  const platformDays: PlatformDay[] = [];
  const deposits: CardDeposit[] = [];
  const invoices: VendorInvoice[] = [];
  const focus: FocusSales[] = [];
  const focusDaily: FocusDaily[] = [];
  const toast: ToastSummary[] = [];

  for (const path of await listFiles(dir)) {
    const file = basename(path);
    const hit = classify(file);
    if (!hit) { flags.push({ severity: 'info', code: 'file_unknown', message: `Didn't recognize "${file}". Skipped.` }); continue; }
    const named = fileDate(file, from);
    const mismatch = (store: string | undefined, what: string) => {
      if (hit.store && store && store !== hit.store) flags.push({ severity: 'important', code: 'file_store_mismatch', store,
        message: `"${file}" is named for ${hit.store} but contains ${what} for ${store}.` });
    };
    try {
      let result: { flags: Flag[] };
      if (hit.kind === 'doordash' || hit.kind === 'grubhub' || hit.kind === 'ubereats') {
        const text = await readFile(path, 'utf8');
        const r = hit.kind === 'doordash' ? parseDoorDash(text) : hit.kind === 'grubhub' ? parseGrubhub(text) : parseUberEats(text, named, hit.store);
        for (const d of r.data) {
          mismatch(d.store, `${d.platform} sales`);
          if (named && d.date && d.date !== named) flags.push({ severity: 'info', code: 'file_date_mismatch', store: d.store,
            message: `"${file}" is named ${shortDate(named)} but its orders are from ${shortDate(d.date)}.` });
        }
        platformDays.push(...r.data);
        result = r;
      } else if (hit.kind === 'shift4') {
        const r = parseShift4(await readFile(path));
        r.data.forEach((d) => mismatch(d.store, 'card deposits'));
        deposits.push(...r.data);
        result = r;
      } else if (hit.kind === 'sygma') {
        const r = parseSygma(await readFile(path));
        r.data.forEach((d) => mismatch(d.store, `Sygma invoice ${d.invoiceNumber}`));
        invoices.push(...r.data);
        result = r;
      } else if (hit.kind === 'pfg') {
        const r = parsePfg(await pdfLines(path));
        r.data.forEach((d) => mismatch(d.store, `PFG invoice ${d.invoiceNumber}`));
        invoices.push(...r.data);
        result = r;
      } else if (hit.kind === 'focusDaily' || hit.kind === 'toast') {
        const text = await readFile(path, 'utf8');
        const r = hit.kind === 'focusDaily' ? parseFocusDaily(text) : parseToastSummary(text);
        mismatch(r.data.store, hit.kind === 'focusDaily' ? 'Focus sales' : 'Toast sales');
        if (hit.kind === 'focusDaily') { focusDaily.push(r.data as FocusDaily); flags.push(...checkFocusDaily(r.data as FocusDaily)); }
        else { toast.push(r.data as ToastSummary); flags.push(...checkToastSummary(r.data as ToastSummary)); }
        result = r;
      } else {
        const r = parseFocusNetSales((await pdfLines(path)).flat());
        focus.push(...r.data);
        result = r;
      }
      flags.push(...result.flags);
      filesRead.push({ file, kind: hit.kind, store: hit.store });
    } catch (err) {
      flags.push({ severity: 'urgent', code: 'file_unreadable', store: hit.store,
        message: `Couldn't read "${file}": ${(err as Error).message}` });
    }
  }

  const lastYear = (d: ISODate) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  const tp = checkThirdParty(platformDays.filter((d) => !d.date || inRange(d.date, from, to)));
  flags.push(...tp.flags);

  const exact = <T extends { store?: string; from: ISODate; to: ISODate }>(list: T[], store: string) =>
    list.find((x) => x.store === store && x.from === from && x.to === to);
  for (const s of STORES) {
    for (const [label, list] of [['Focus', focusDaily], ['Toast', toast]] as const) {
      for (const x of list.filter((y) => y.store === s.code && !(y.from === from && y.to === to))) {
        flags.push({ severity: 'important', code: 'pos_period_mismatch', store: s.code,
          message: `${s.code}: ${label} report covers ${dayList(eachDay(x.from, x.to))}, not ${dayList(eachDay(from, to))}. It wasn't used in the report; run it for the same dates.` });
      }
    }
  }

  const channelDays: ChannelDay[] = [
    ...focusDaily.filter((f) => f.store).map((f) => ({ store: f.store!, channel: 'Focus' as const, date: f.from, to: f.to, cents: f.netSalesCents })),
    ...toast.filter((t) => t.store).map((t) => ({ store: t.store!, channel: 'Toast' as const, date: t.from, to: t.to, cents: t.netSalesCents })),
    ...platformDays.filter((d) => d.store && d.date).map((d) => ({ store: d.store!, channel: d.platform, date: d.date!, cents: d.salesCents })),
    ...deposits.filter((d) => d.store).map((d) => ({ store: d.store!, channel: 'Shift4' as const, date: d.batchDate, cents: d.cents })),
  ];

  const stores: StoreWeekData[] = STORES.map((s) => {
    const daily = checkDailyChannels(s, from, to, channelDays);
    flags.push(...daily.flags);
    const inv = (vendor: VendorInvoice['vendor']) => invoices.filter((i) => i.store === s.code && i.vendor === vendor && inRange(i.date, from, to));
    const thisYear = focus.find((f) => f.store === s.code && inRange(f.date, from, to));
    const ly = focus.find((f) => f.store === s.code && inRange(f.date, lastYear(from), lastYear(to)));
    const hasCardFile = filesRead.some((f) => f.kind === 'shift4' && f.store === s.code);
    const card = hasCardFile ? checkCardDeposits(s.code, from, to, deposits) : undefined;
    if (card) flags.push(...card.flags);
    const posDay = exact(focusDaily, s.code);
    if (card && posDay) flags.push(...checkCardVsPos(s.code, from, to, posDay.cardCents, deposits));
    const expected = [...(s.brands.includes('CSC') ? ['Sygma'] : []), ...(s.brands.includes('WP') ? ['PFG'] : [])];
    for (const vendor of expected) {
      const named = filesRead.some((f) => f.kind === vendor.toLowerCase() && f.store === s.code);
      if (!named) flags.push({ severity: 'important', code: 'invoice_file_missing', store: s.code,
        message: `${s.code}: no ${vendor} food cost file for ${shortDate(from)} to ${shortDate(to)}.` });
    }
    if (!thisYear && !exact(focusDaily, s.code)) flags.push({ severity: 'important', code: 'focus_missing', store: s.code,
      message: `${s.code}: no Focus net sales for ${shortDate(from)} to ${shortDate(to)}.` });
    return {
      store: s.code, name: s.name, brands: s.brands,
      focusCents: thisYear?.myFocusCents, focusLastYearCents: ly?.myFocusCents,
      sygmaCents: sumCents(inv('Sygma').map((i) => i.totalCents)), sygmaInvoices: inv('Sygma').map((i) => i.invoiceNumber),
      pfgCents: sumCents(inv('PFG').map((i) => i.totalCents)), pfgInvoices: inv('PFG').map((i) => i.invoiceNumber),
      cardDepositedCents: card?.depositedCents ?? 0, cardBatches: card?.batches ?? 0,
      platforms: tp.totals.filter((t) => t.store === s.code),
      channels: daily.grid,
      focusDaily: exact(focusDaily, s.code),
      toast: exact(toast, s.code),
      foodPaidOutCents: (() => { const f = exact(focusDaily, s.code); return f ? focusFoodPaidOutCents(f) : undefined; })(),
    };
  });

  flags.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.store ?? '').localeCompare(b.store ?? ''));
  return { from, to, filesRead, stores, flags };
}
