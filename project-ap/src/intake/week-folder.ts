// Reads one week's folder of reports (as Fahad sends them), parses every file it recognizes,
// cross-checks file names against contents, and runs the third-party and card deposit checks.
// File names start with the store code: BT_DD_SALES_REPORT 1-DEC.csv, TB_SHIFT4_DEPOSIT_REPORT 2-5 DEC.xls ...

import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { type ISODate, eachDay, inRange, shortDate } from '../dates.ts';
import { type Cents, sumCents } from '../money.ts';
import type { Flag, Severity } from '../flags.ts';
import { STORES, storeByCode, storeByNumber } from '../config/stores.ts';
import { pdfLines } from '../ingest/pdf.ts';
import { csvRecords } from '../ingest/csv.ts';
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
import { checkOloVsPlatforms, checkThirdParty, type PlatformTotal } from '../third-party.ts';
import { checkCardDeposits, checkCardVsPos } from '../card-deposits.ts';
import { parseOlo, type OloProviderDay } from '../parsers/olo.ts';
import { parseEzcater, type EzcaterPayout } from '../parsers/ezcater.ts';
import { parseToastWeek, type ToastWeek } from '../parsers/toast-week.ts';
import { parseFocusPayroll, type FocusPayroll } from '../parsers/focus-payroll.ts';
import { laborFromPayroll, type LaborConfig, type PayrollLabor } from '../labor-payroll.ts';
import { weeklyChecklist, type ChecklistRow } from '../weekly-checklist.ts';
import { checkDailyChannels, dayList, type ChannelDay, type ChannelGrid } from '../daily-channels.ts';

export type FileKind = 'doordash' | 'ubereats' | 'grubhub' | 'shift4' | 'sygma' | 'pfg' | 'focus' | 'focusDaily' | 'toast'
  | 'toastWeek' | 'olo' | 'ezcater' | 'payroll';

const PATTERNS: [FileKind, RegExp][] = [
  ['doordash', /^([A-Z]{2})_DD_SALES_REPORT/i],
  ['ubereats', /^([A-Z]{2})_UE_SALES_REPORT/i],
  ['grubhub', /^([A-Z]{2})_GH_SALES_REPORT/i],
  ['shift4', /^([A-Z]{2})_SHIFT4_DEPOSIT_REPORT/i],
  ['shift4', /^Shift4_([A-Z]{2})_/i],
  ['toastWeek', /^TOAST_((?:WTZ)?S-?\d+|[A-Z]{2})_SALES_REPORT/i],
  ['olo', /^OLO_([A-Z]{2})_/i],
  ['ezcater', /^ezCater_Financial_Report/i],
  ['payroll', /^FOCUS_.*payroll/i],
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
    if (!m) continue;
    if (!m[1]) return { kind, store: undefined };
    // Toast weekly files are named by the Wetzel's store ID (WTZS-937); look up the store code.
    const id = m[1].toUpperCase();
    return { kind, store: /^[A-Z]{2}$/.test(id) ? id : storeByNumber(id.replace(/^WTZ/, ''))?.code ?? id };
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
  /** Toast weekly sales report (per day) for this Monday-to-Sunday week. */
  toastWeek?: ToastWeek;
  /** ezCater payouts sent during the period. */
  ezcater: EzcaterPayout[];
  /** Olo orders by provider and day (website, app and third parties). */
  olo: OloProviderDay[];
  /** Labor from the Focus payroll report for exactly this period. */
  labor?: PayrollLabor;
  /** Weekly reports received or missing. */
  checklist: ChecklistRow[];
}

export interface WeekIntake {
  from: ISODate;
  to: ISODate;
  filesRead: { file: string; kind: FileKind; store?: string }[];
  stores: StoreWeekData[];
  flags: Flag[];
  /** Rows of the inbox script's _received.csv files: when each report arrived and from whom. */
  received: ReceivedFile[];
}

export interface ReceivedFile { received: string; from: string; subject: string; file: string }

export function parseReceivedLog(text: string): ReceivedFile[] {
  return csvRecords(text, ['received', 'from', 'subject', 'file']).map((r) => ({
    received: r['received'] ?? '', from: r['from'] ?? '', subject: r['subject'] ?? '', file: r['file'] ?? '' }));
}

/** The store a parsed file belongs to, when its name doesn't say (payroll, Olo, ezCater...). */
function fileStore(result: { data?: unknown }): string | undefined {
  const d = result.data as { store?: string } | { store?: string }[] | undefined;
  if (Array.isArray(d)) { const s = [...new Set(d.map((x) => x.store).filter(Boolean))]; return s.length === 1 ? s[0] : undefined; }
  return d?.store;
}

const ORDER: Record<Severity, number> = { urgent: 0, important: 1, info: 2 };

export interface WeekFolderOptions {
  /** Names, cash/payroll, rates, flat managers and Extra per store (data/labor.json). */
  labor?: LaborConfig;
}

export async function readWeekFolder(dir: string, from: ISODate, to: ISODate, options: WeekFolderOptions = {}): Promise<WeekIntake> {
  const flags: Flag[] = [];
  const filesRead: WeekIntake['filesRead'] = [];
  const platformDays: PlatformDay[] = [];
  const deposits: CardDeposit[] = [];
  const invoices: VendorInvoice[] = [];
  const focus: FocusSales[] = [];
  const focusDaily: FocusDaily[] = [];
  const toast: ToastSummary[] = [];
  const toastWeeks: ToastWeek[] = [];
  const olo: OloProviderDay[] = [];
  const oloStores = new Map<OloProviderDay, string>();
  const ezcater: EzcaterPayout[] = [];
  const payrolls: FocusPayroll[] = [];
  const received: ReceivedFile[] = [];
  const monday = new Date(Date.parse(`${from}T00:00:00Z`)).getUTCDay() === 1;

  for (const path of await listFiles(dir)) {
    const file = basename(path);
    // The AP inbox script's log of what arrived; read separately.
    if (file === '_received.csv') { received.push(...parseReceivedLog(await readFile(path, 'utf8'))); continue; }
    const hit = classify(file);
    if (!hit) { flags.push({ severity: 'info', code: 'file_unknown', message: `Didn't recognize "${file}". Skipped.` }); continue; }
    const named = fileDate(file, from);
    const mismatch = (store: string | undefined, what: string) => {
      if (hit.store && store && store !== hit.store) flags.push({ severity: 'important', code: 'file_store_mismatch', store,
        message: `"${file}" is named for ${hit.store} but contains ${what} for ${store}.` });
    };
    try {
      let result: { flags: Flag[]; data?: unknown };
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
        // The same batch can arrive in two files (a daily and a weekly export). Keep it once.
        const seen = new Set(deposits.map((d) => `${d.merchantId}|${d.reference}|${d.cents}`));
        deposits.push(...r.data.filter((d) => !seen.has(`${d.merchantId}|${d.reference}|${d.cents}`)));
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
      } else if (hit.kind === 'toastWeek') {
        if (!monday) throw new Error(`Toast weekly reports need a week that starts on Monday (got ${from}).`);
        const r = parseToastWeek(await readFile(path), from, hit.store && storeByCode(hit.store) ? hit.store : undefined);
        toastWeeks.push(r.data);
        result = r;
      } else if (hit.kind === 'olo') {
        const r = parseOlo(await readFile(path));
        mismatch(r.data.store, 'Olo orders');
        platformDays.push(...r.data.days);
        for (const p of r.data.providers) { olo.push(p); if (r.data.store) oloStores.set(p, r.data.store); }
        result = r;
      } else if (hit.kind === 'ezcater') {
        const r = parseEzcater(await readFile(path));
        ezcater.push(...r.data);
        result = r;
      } else if (hit.kind === 'payroll') {
        const r = parseFocusPayroll(await readFile(path));
        payrolls.push(r.data);
        result = r;
      } else {
        const r = parseFocusNetSales((await pdfLines(path)).flat());
        focus.push(...r.data);
        result = r;
      }
      flags.push(...result.flags);
      filesRead.push({ file, kind: hit.kind, store: hit.store ?? fileStore(result) });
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
    for (const [label, list] of [['Focus', focusDaily], ['Toast', toast], ['Payroll', payrolls]] as const) {
      for (const x of list.filter((y) => y.store === s.code && !(y.from === from && y.to === to))) {
        flags.push({ severity: 'important', code: 'pos_period_mismatch', store: s.code,
          message: `${s.code}: ${label} report covers ${dayList(eachDay(x.from, x.to))}, not ${dayList(eachDay(from, to))}. It wasn't used in the report; run it for the same dates.` });
      }
    }
  }

  const channelDays: ChannelDay[] = [
    ...focusDaily.filter((f) => f.store).map((f) => ({ store: f.store!, channel: 'Focus' as const, date: f.from, to: f.to, cents: f.netSalesCents })),
    ...toast.filter((t) => t.store).map((t) => ({ store: t.store!, channel: 'Toast' as const, date: t.from, to: t.to, cents: t.netSalesCents })),
    ...toastWeeks.filter((t) => t.store).flatMap((t) => t.days.map((d) => ({ store: t.store!, channel: 'Toast' as const, date: d.date, cents: d.netSalesCents }))),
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
    flags.push(...checkOloVsPlatforms(s.code, olo.filter((p) => oloStores.get(p) === s.code && inRange(p.date, from, to)),
      platformDays.filter((d) => d.store === s.code)));
    const payroll = exact(payrolls, s.code);
    const labor = payroll ? laborFromPayroll(payroll, options.labor) : undefined;
    if (labor) flags.push(...labor.flags);
    const posDay = exact(focusDaily, s.code);
    if (card && posDay) flags.push(...checkCardVsPos(s.code, from, to, posDay.cardCents, deposits));
    const file = (kind: FileKind) => filesRead.some((f) => f.kind === kind && f.store === s.code);
    const list = weeklyChecklist(s, from, to, {
      'Focus sales report': !!thisYear || !!exact(focusDaily, s.code),
      'Toast sales report': !!exact(toast, s.code) || toastWeeks.some((t) => t.store === s.code && t.from === from && t.to === to),
      'Sygma invoices': file('sygma') || inv('Sygma').length > 0,
      'PFG invoices': file('pfg') || inv('PFG').length > 0,
      'Shift4 deposits': hasCardFile,
      'Olo orders': file('olo'),
      'Focus payroll': !!payroll,
    });
    flags.push(...list.flags);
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
      toastWeek: toastWeeks.find((t) => t.store === s.code && t.from === from && t.to === to),
      ezcater: ezcater.filter((e) => e.store === s.code && inRange(e.sentOn, from, to)),
      olo: olo.filter((p) => oloStores.get(p) === s.code && inRange(p.date, from, to)),
      labor,
      checklist: list.rows,
      foodPaidOutCents: (() => { const f = exact(focusDaily, s.code); return f ? focusFoodPaidOutCents(f) : undefined; })(),
    };
  });

  flags.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.store ?? '').localeCompare(b.store ?? ''));
  return { from, to, filesRead, stores, flags, received };
}
