// Channel check: for every store, each revenue channel should have a report with a positive number.
// Shift4 and the online platforms report per day. Focus and Toast come as weekly reports: a record with a
// `to` date covers every day from `date` to `to`, and its total is checked once.

import { type Cents, formatCents } from './money.ts';
import { type ISODate, eachDay, shortDate } from './dates.ts';
import type { Flag } from './flags.ts';
import { type Channel, type StoreConfig, channelsFor } from './config/stores.ts';

export interface ChannelDay {
  store: string;
  channel: Channel;
  date: ISODate;
  /** Last day covered, for a report that covers a period (weekly Focus / Toast). */
  to?: ISODate;
  cents: Cents;
}

export type CellStatus = 'ok' | 'missing' | 'zero' | 'negative';

export interface ChannelGrid {
  store: string;
  days: ISODate[];
  channels: Channel[];
  /** cells[channel][day index] */
  cells: Record<string, CellStatus[]>;
}

/** Joins dates into short ranges: Nov 30, Dec 2–4, Dec 6 */
export function dayList(days: ISODate[]): string {
  const parts: string[] = [];
  let start = 0;
  for (let i = 1; i <= days.length; i++) {
    const prev = days[i - 1];
    const next = new Date(Date.parse(`${prev}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    if (i === days.length || days[i] !== next) {
      const a = days[start], b = prev;
      parts.push(a === b ? shortDate(a) : a.slice(0, 7) === b.slice(0, 7) ? `${shortDate(a)}–${Number(b.slice(8))}` : `${shortDate(a)}–${shortDate(b)}`);
      start = i;
    }
  }
  return parts.join(', ');
}

export function checkDailyChannels(store: StoreConfig, from: ISODate, to: ISODate, records: ChannelDay[]) {
  const days = eachDay(from, to);
  const channels = channelsFor(store);
  const cells: Record<string, CellStatus[]> = {};
  const flags: Flag[] = [];
  const flagged = new Set<string>();
  for (const channel of channels) {
    cells[channel] = days.map((day) => {
      const hits = records.filter((r) => r.store === store.code && r.channel === channel && day >= r.date && day <= (r.to ?? r.date));
      if (hits.length === 0) return 'missing';
      const total = hits.reduce((a, r) => a + r.cents, 0);
      const span = hits.length === 1 && hits[0].to && hits[0].to !== hits[0].date ? dayList(eachDay(hits[0].date, hits[0].to)) : shortDate(day);
      const once = (key: string, flag: Flag) => { if (!flagged.has(key)) { flagged.add(key); flags.push(flag); } };
      if (total < 0) {
        once(`${channel}|${span}|neg`, { severity: 'urgent', code: 'channel_negative', store: store.code,
          message: `${store.code}, ${channel} ${span}: sales are negative (${formatCents(total)}). Check for refunds or a reversal.` });
        return 'negative';
      }
      if (total === 0) {
        // A day with no website orders is common; for Olo it is a note, not an alarm.
        once(`${channel}|${span}|zero`, channel === 'Olo'
          ? { severity: 'info', code: 'channel_zero', store: store.code, message: `${store.code}, Olo ${span}: no website or app orders.` }
          : { severity: 'important', code: 'channel_zero', store: store.code,
            message: `${store.code}, ${channel} ${span}: $0.00 sales. Was the store closed or the channel down?` });
        return 'zero';
      }
      return 'ok';
    });
    const missing = days.filter((_, i) => cells[channel][i] === 'missing');
    if (missing.length === days.length) {
      flags.push({ severity: 'info', code: 'channel_no_data', store: store.code,
        message: `${store.code}, ${channel}: no reports for ${shortDate(from)} to ${shortDate(to)}.` });
    } else if (missing.length) {
      flags.push({ severity: 'important', code: 'channel_missing', store: store.code,
        message: `${store.code}, ${channel}: no report for ${dayList(missing)}.` });
    }
  }
  return { grid: { store: store.code, days, channels, cells } as ChannelGrid, flags };
}
