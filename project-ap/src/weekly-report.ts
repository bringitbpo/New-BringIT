// Weekly report: total sales, orders and food cost % per store and for all stores.
//   Food cost % = food purchased in the week / total sales in the week x 100

import { type Cents, sumCents } from './money.ts';
import { type ISODate, inRange } from './dates.ts';
import type { Flag } from './flags.ts';

export interface SalesLine {
  store: string;
  /** e.g. "In-store", "DoorDash", "Uber Eats", "Grubhub". */
  channel: string;
  date: ISODate;
  salesCents: Cents;
  orders: number;
}

export interface FoodPurchase {
  store: string;
  date: ISODate;
  vendor: string;
  cents: Cents;
}

export interface StoreWeek {
  store: string;
  salesCents: Cents;
  orders: number;
  salesByChannel: Record<string, Cents>;
  foodPurchasesCents: Cents;
  /** null when there were no sales. Rounded to 1 decimal. */
  foodCostPct: number | null;
  /** Average sale per order in cents, null when no orders. */
  averageOrderCents: Cents | null;
}

export interface WeeklyReport {
  weekStart: ISODate;
  weekEnd: ISODate;
  stores: StoreWeek[];
  total: StoreWeek;
  flags: Flag[];
}

export interface WeeklyOptions {
  /** Flag a store whose food cost % is above this. */
  foodCostTargetPct?: number;
}

function summarize(store: string, sales: SalesLine[], purchases: FoodPurchase[]): StoreWeek {
  const salesCents = sumCents(sales.map((s) => s.salesCents));
  const orders = sales.reduce((a, s) => a + s.orders, 0);
  const salesByChannel: Record<string, Cents> = {};
  for (const s of sales) salesByChannel[s.channel] = (salesByChannel[s.channel] ?? 0) + s.salesCents;
  const foodPurchasesCents = sumCents(purchases.map((p) => p.cents));
  return {
    store, salesCents, orders, salesByChannel, foodPurchasesCents,
    foodCostPct: salesCents > 0 ? Math.round((foodPurchasesCents / salesCents) * 1000) / 10 : null,
    averageOrderCents: orders > 0 ? Math.round(salesCents / orders) : null,
  };
}

export function weeklyReport(
  weekStart: ISODate,
  weekEnd: ISODate,
  sales: SalesLine[],
  purchases: FoodPurchase[],
  options: WeeklyOptions = {},
): WeeklyReport {
  const weekSales = sales.filter((s) => inRange(s.date, weekStart, weekEnd));
  const weekPurchases = purchases.filter((p) => inRange(p.date, weekStart, weekEnd));
  const storeNames = [...new Set([...weekSales.map((s) => s.store), ...weekPurchases.map((p) => p.store)])].sort();

  const stores = storeNames.map((name) =>
    summarize(name, weekSales.filter((s) => s.store === name), weekPurchases.filter((p) => p.store === name)));
  const total = summarize('All stores', weekSales, weekPurchases);

  const flags: Flag[] = [];
  for (const s of stores) {
    if (s.salesCents === 0) {
      flags.push({ severity: 'important', code: 'no_sales', store: s.store,
        message: `${s.store}: no sales recorded for the week. Check that the reports came in.` });
    } else if (options.foodCostTargetPct !== undefined && s.foodCostPct !== null && s.foodCostPct > options.foodCostTargetPct) {
      flags.push({ severity: 'important', code: 'food_cost_high', store: s.store,
        message: `${s.store}: food cost is ${s.foodCostPct}% of sales, above the ${options.foodCostTargetPct}% target.` });
    }
  }
  return { weekStart, weekEnd, stores, total, flags };
}
