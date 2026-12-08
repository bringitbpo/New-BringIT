// Missing-report check: each store's reports should arrive by a set time. Flag any that didn't.

import { type ISODate, addDays, parseDate, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';

export interface ExpectedReport {
  store: string;
  /** e.g. "DoorDash daily sales". */
  source: string;
  /** Time the report should be in the inbox, "HH:MM" store time. */
  dueBy: string;
  /** The report for business day D arrives on D + this many days. Default 1 (next morning). */
  arrivesDaysAfter?: number;
  /** Days of the week the store is open / the report is sent. 0 = Sunday. Default every day. */
  weekdays?: number[];
}

export interface ReceivedReport {
  store: string;
  source: string;
  /** The business day the report covers. */
  businessDate: ISODate;
}

/** `now` = "YYYY-MM-DDTHH:MM" in store time. Returns one flag per report that is past due and not received. */
export function missingReports(
  expected: ExpectedReport[],
  received: ReceivedReport[],
  businessDate: ISODate,
  now: string,
): Flag[] {
  const weekday = new Date(parseDate(businessDate)).getUTCDay();
  const flags: Flag[] = [];
  for (const e of expected) {
    if (e.weekdays && !e.weekdays.includes(weekday)) continue;
    const dueAt = `${addDays(businessDate, e.arrivesDaysAfter ?? 1)}T${e.dueBy}`;
    if (now < dueAt) continue;
    const got = received.some((r) => r.store === e.store && r.source === e.source && r.businessDate === businessDate);
    if (!got) {
      flags.push({ severity: 'important', code: 'report_missing', store: e.store,
        message: `${e.store}: ${e.source} for ${shortDate(businessDate)} did not come in (expected by ${e.dueBy}).` });
    }
  }
  return flags;
}
