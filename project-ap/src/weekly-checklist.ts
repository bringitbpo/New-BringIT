// Weekly checklist: the weekly reports each store should send. Daily reports (DoorDash, Uber Eats, Grubhub, Shift4
// batches, Olo days) are checked day by day in the channel grid; this list covers the files AP needs once a week.
// Edit CHECKLIST to add or drop a report.

import type { Flag } from './flags.ts';
import type { ISODate } from './dates.ts';
import { shortDate } from './dates.ts';
import type { StoreConfig } from './config/stores.ts';

export type ChecklistItem = 'Focus sales report' | 'Toast sales report' | 'Sygma invoices' | 'PFG invoices'
  | 'Shift4 deposits' | 'Olo orders' | 'Focus payroll';

/** Which brand needs the report (undefined = every store). */
export const CHECKLIST: { item: ChecklistItem; brand?: 'CSC' | 'WP'; action: string }[] = [
  { item: 'Focus sales report', brand: 'CSC', action: 'Send the Focus Daily Sales Report for the week.' },
  { item: 'Toast sales report', brand: 'WP', action: 'Send the Toast sales report for the week.' },
  { item: 'Sygma invoices', brand: 'CSC', action: 'Send the Sygma invoices for the week.' },
  { item: 'PFG invoices', brand: 'WP', action: 'Send the PFG invoices for the week.' },
  { item: 'Shift4 deposits', action: 'Send the Shift4 deposit report.' },
  { item: 'Olo orders', brand: 'CSC', action: 'Send the Olo itemized orders report.' },
  { item: 'Focus payroll', action: 'Send the Focus payroll report for the week.' },
];

export interface ChecklistRow { item: ChecklistItem; received: boolean }

export function weeklyChecklist(store: StoreConfig, from: ISODate, to: ISODate, have: Partial<Record<ChecklistItem, boolean>>) {
  const rows: ChecklistRow[] = [];
  const flags: Flag[] = [];
  for (const c of CHECKLIST) {
    if (c.brand && !store.brands.includes(c.brand)) continue;
    const received = !!have[c.item];
    rows.push({ item: c.item, received });
    if (!received) flags.push({ severity: 'important', code: 'report_missing', store: store.code,
      message: `${store.code}: no ${c.item} for ${shortDate(from)} to ${shortDate(to)}.` });
  }
  return { rows, flags };
}

/** What to do for a missing checklist item, by its message. */
export function checklistAction(message: string): string | undefined {
  return CHECKLIST.find((c) => message.includes(` no ${c.item} `))?.action;
}
