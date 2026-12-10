// AP's briefing: turns the flags from a run into a short summary AP can read out loud, with what to do for each item.
// The text is written to be spoken (no tables or symbols that sound odd), and also works on the dashboard.

import type { Flag, Severity } from './flags.ts';
import { checklistAction } from './weekly-checklist.ts';

/** What to do next, by flag code. Codes without an entry are explained by their message alone. */
export const ACTIONS: Record<string, string> = {
  bill_due: 'Schedule the payment.',
  bill_unpaid: 'Check whether it was paid; if not, pay it today.',
  card_batch_combined: 'Ask the manager to close the card batch every night.',
  card_batch_missing: 'Ask the manager to check the terminal and settle the batch.',
  card_deposit_slow: 'Check the deposit with Shift4.',
  card_duplicate: 'Check with Shift4 that the batch was not deposited twice.',
  card_mismatch: 'Compare the POS card total with the Shift4 batch for that day.',
  card_pos_mismatch: 'Compare the Focus card total with the Shift4 batches day by day.',
  channel_missing: 'Get the missing report, or confirm the channel was closed.',
  channel_negative: 'Look for refunds or reversals on that channel.',
  channel_zero: 'Confirm whether the store or channel was closed.',
  deposit_short: 'Ask the manager for the missing cash and the deposit slip.',
  deposit_slip_missing: 'Ask the manager for the deposit slip.',
  file_date_mismatch: 'Check the file was exported for the right date.',
  file_store_mismatch: 'Check the file was exported for the right store.',
  file_unreadable: 'Export the report again and resend it.',
  labor_long_shift: 'Check with the manager for a missed clock-out.',
  labor_shift_incomplete: 'Have the manager fix the time card.',
  paidout_card_receipt: 'Confirm with the manager why cash was taken for a card purchase.',
  paidout_self_approved: 'Have a second person approve paid-outs.',
  pos_deposit_not_entered: 'Have the manager enter the cash deposit in the POS.',
  pos_over_short: 'Ask the manager to recount and explain the difference.',
  pos_drawer_over_short: 'Ask the manager to recount and explain the difference.',
  pos_period_mismatch: 'Run the report again for the same dates.',
  pos_unpaid_orders: 'Have the manager close or void the open orders.',
  pos_wp_in_focus: "Remind staff to ring Wetzel's items on Toast.",
  receipt_missing: 'Ask the manager for the receipt.',
  receipt_short: 'Ask the manager for the change or the missing receipt.',
  tp_error_charge: 'Dispute the error charge with the platform.',
  tp_fees_high: 'Review the fees on the platform statement.',
  trend_food_cost_up: 'Review invoices and paid-outs for the week.',
  trend_labor_up: 'Review the schedule and overtime.',
  trend_repeat_flag: 'Fix the cause with the store manager.',
  trend_sales_drop: 'Check for closures, platform downtime, or a missing report.',
  ue_item_report: 'Export the Uber Eats store summary instead.',
};

export interface BriefingItem { severity: Severity; store?: string; message: string; action?: string }

export interface Briefing {
  urgent: BriefingItem[];
  important: BriefingItem[];
  info: BriefingItem[];
  /** Plain sentences for text-to-speech. */
  spoken: string;
}

const speakable = (s: string) => s.replace(/–/g, ' to ').replace(/\s+/g, ' ').trim();
const count = (n: number, word: string) => `${n === 0 ? 'no' : n} ${word}${n === 1 ? '' : 's'}`;

export function buildBriefing(title: string, flags: Flag[], options: { maxSpokenPerLevel?: number } = {}): Briefing {
  const max = options.maxSpokenPerLevel ?? 5;
  const seen = new Set<string>();
  const items: BriefingItem[] = [];
  for (const f of flags) {
    if (seen.has(f.message)) continue;
    seen.add(f.message);
    const action = f.code === 'report_missing' ? checklistAction(f.message) ?? 'Ask the store for the missing report.' : ACTIONS[f.code];
    items.push({ severity: f.severity, store: f.store, message: f.message, action });
  }
  const by = (s: Severity) => items.filter((i) => i.severity === s);
  const urgent = by('urgent');
  const important = by('important');
  const info = by('info');

  const lines = [`${title}. I found ${count(urgent.length, 'urgent item')} and ${count(important.length, 'item')} to review.`];
  const say = (list: BriefingItem[], intro: string) => {
    if (!list.length) return;
    lines.push(intro);
    for (const i of list.slice(0, max)) lines.push(speakable(`${i.message}${i.action ? ` ${i.action}` : ''}`));
    if (list.length > max) lines.push(`And ${list.length - max} more on the dashboard.`);
  };
  say(urgent, 'Urgent first.');
  say(important, urgent.length ? 'Next, to review.' : 'To review.');
  if (info.length) lines.push(`There ${info.length === 1 ? 'is 1 note' : `are ${info.length} notes`} for your information on the dashboard.`);
  if (!urgent.length && !important.length) lines.push('Everything checks out.');
  return { urgent, important, info, spoken: lines.join('\n') };
}
