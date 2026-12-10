// Usage:
//   npm run bills                                  reminders for today + bills due in the next 30 days
//   npm run bills -- --today 2026-12-12 --days 14
//   npm run bills -- --paid insurance-bt 2026-12-16 412.50     record a payment
// Bills live in data/bills.json (see bills.example.json). --file <path> to use another file.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { billAlerts, billsOf, recordPayment, upcomingBills, type BillBook } from '../bills.ts';
import { shortDate } from '../dates.ts';
import { toCents } from '../money.ts';

const args = process.argv.slice(2);
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const file = opt('file') ?? 'data/bills.json';
const today = opt('today') ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
let book: BillBook;
try { book = JSON.parse(await readFile(file, 'utf8')) as BillBook; }
catch { console.error(`No bills file at ${file}. Copy bills.example.json there and fill in your bills.`); process.exit(1); }
book.payments ??= [];

const paid = args.indexOf('--paid');
if (paid >= 0) {
  const [id, date, amount] = args.slice(paid + 1, paid + 4);
  if (!id || !date || !amount) { console.error('Usage: --paid <bill id> <YYYY-MM-DD> <amount>'); process.exit(1); }
  book = recordPayment(book, id, date, toCents(Number(amount)));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(book, null, 2) + '\n');
  console.log(`Recorded ${amount} for ${id} on ${date}.`);
}

const alerts = billAlerts(billsOf(book), book.payments, today);
console.log(`Bills, ${shortDate(today)}\n\nReminders (${alerts.length}):`);
for (const f of alerts) console.log(`  [${f.severity}] ${f.message}`);
if (!alerts.length) console.log('  Nothing due soon or overdue.');
const days = Number(opt('days') ?? 30);
console.log(`\nDue in the next ${days} days:`);
for (const u of upcomingBills(book.bills, book.payments, today, days))
  console.log(`  ${shortDate(u.due).padEnd(7)} ${(u.bill.store ? `${u.bill.store} ` : '') + u.bill.name}`.padEnd(45) + ` ${u.amount}${u.paid ? '  (paid)' : ''}`);
