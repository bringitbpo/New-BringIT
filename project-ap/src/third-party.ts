// Third-party delivery check: totals per store and platform, problems the platforms report
// (cancellations, missing/incorrect orders, error charges), fee level, and (when POS totals are given)
// whether the platform's sales match what the POS recorded for that platform.

import { type Cents, formatCents, sumCents } from './money.ts';
import { type ISODate, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';
import type { Brand, Platform, PlatformDay } from './parsers/types.ts';

export interface PosPlatformSales { store: string; platform: Platform; brand?: Brand; date: ISODate; cents: Cents }

export interface PlatformTotal {
  store: string;
  platform: Platform;
  brand: Brand;
  days: ISODate[];
  salesCents: Cents;
  orders?: number;
  feesCents?: Cents;
  promoCents?: Cents;
  taxWithheldCents?: Cents;
  netPayoutCents?: Cents;
  /** Fees (not promotions or tax) as % of sales, when the report has fees. */
  feePct?: number;
}

export interface ThirdPartyOptions {
  toleranceCents?: Cents;
  /** Flag when platform fees are above this % of sales. */
  maxFeePct?: number;
}

export function checkThirdParty(days: PlatformDay[], pos: PosPlatformSales[] = [], options: ThirdPartyOptions = {}) {
  const tol = options.toleranceCents ?? 100;
  const flags: Flag[] = [];
  const totals = new Map<string, PlatformTotal>();
  for (const d of days) {
    const store = d.store ?? '?';
    const where = `${store}, ${d.platform}${d.date ? ` ${shortDate(d.date)}` : ''}`;
    if (d.cancelledOrders) flags.push({ severity: 'info', code: 'tp_cancelled', store,
      message: `${where}: ${d.cancelledOrders} cancelled order${d.cancelledOrders > 1 ? 's' : ''}.` });
    if (d.problemOrders) flags.push({ severity: 'important', code: 'tp_missing_incorrect', store,
      message: `${where}: ${d.problemOrders} order${d.problemOrders > 1 ? 's' : ''} reported missing or incorrect. Check for refunds or a dispute.` });
    if (d.promoCents) flags.push({ severity: 'info', code: 'tp_promo', store,
      message: `${where}: ${formatCents(-d.promoCents)} in promotions paid by the store.` });
    if (d.errorChargeCents) flags.push({ severity: 'important', code: 'tp_error_charge', store,
      message: `${where}: ${formatCents(d.errorChargeCents)} in error charges. Consider disputing.` });

    const key = `${store}|${d.platform}|${d.brand}`;
    const t = totals.get(key) ?? { store, platform: d.platform, brand: d.brand, days: [], salesCents: 0 } as PlatformTotal;
    if (d.date) t.days.push(d.date);
    t.salesCents += d.salesCents;
    if (d.orders !== undefined) t.orders = (t.orders ?? 0) + d.orders;
    if (d.feesCents !== undefined) t.feesCents = (t.feesCents ?? 0) + d.feesCents;
    if (d.promoCents !== undefined) t.promoCents = (t.promoCents ?? 0) + d.promoCents;
    if (d.taxWithheldCents !== undefined) t.taxWithheldCents = (t.taxWithheldCents ?? 0) + d.taxWithheldCents;
    if (d.netPayoutCents !== undefined) t.netPayoutCents = (t.netPayoutCents ?? 0) + d.netPayoutCents;
    totals.set(key, t);
  }
  for (const t of totals.values()) {
    t.days.sort();
    if (t.feesCents !== undefined && t.salesCents > 0) {
      t.feePct = Math.round((-t.feesCents / t.salesCents) * 1000) / 10;
      if (options.maxFeePct !== undefined && t.feePct > options.maxFeePct) flags.push({ severity: 'important', code: 'tp_fees_high', store: t.store,
        message: `${t.store}, ${t.platform}: fees are ${t.feePct}% of sales, above ${options.maxFeePct}%.` });
    }
  }
  for (const p of pos) {
    const platformSales = sumCents(days.filter((d) => d.store === p.store && d.platform === p.platform && d.date === p.date
      && (!p.brand || d.brand === p.brand)).map((d) => d.salesCents));
    const gap = platformSales - p.cents;
    if (Math.abs(gap) > tol) flags.push({ severity: 'important', code: 'tp_pos_mismatch', store: p.store,
      message: `${p.store}, ${p.platform} ${shortDate(p.date)}: platform shows ${formatCents(platformSales)} but POS recorded ${formatCents(p.cents)} (${formatCents(Math.abs(gap))} ${gap > 0 ? 'missing from POS' : 'more in POS'}).` });
  }
  return { totals: [...totals.values()], flags };
}
