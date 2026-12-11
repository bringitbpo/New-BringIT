// Usage: npm run week -- <folder> --from 2026-11-30 [--to 2026-12-06] [--report] [--save] [--memory file]
// --report also prints each store's weekly report draft and what it still needs.
// --drive downloads the week from Google Drive (Project AP - Reports/<from>/) into data/weeks/<from>/ first;
//   the folder argument is then optional. Key file: data/google-service-account.json (--key <file>).
// --labor <file> is the staff list: cash/payroll, rates, flat managers, Extra (default data/labor.json).
// --brief prints AP's spoken-style briefing with what to do for each item.
// --save stores each store's results in AP memory (default data/ap-memory.json) and compares with past weeks.
// Reads the week's reports and prints what AP found per store, then every flag.

import { readWeekFolder } from '../intake/week-folder.ts';
import { addDays } from '../dates.ts';
import { readFile } from 'node:fs/promises';
import { downloadWeek, type ServiceAccount } from '../drive/drive.ts';
import { laborDetail, type LaborConfig } from '../labor-payroll.ts';
import { formatCents } from '../money.ts';
import { draftStoreWeek } from '../weekly-draft.ts';
import { buildBriefing } from '../briefing.ts';
import { billAlerts, billsOf, type BillBook } from '../bills.ts';
import { shortDate } from '../dates.ts';
import { loadMemory, remember, saveMemory, weekRecord, weekTrends } from '../memory.ts';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const valued = new Set(['--from', '--to', '--memory', '--labor', '--bills', '--key']);
let dir = args.find((a, i) => !a.startsWith('--') && !valued.has(args[i - 1]));
const from = opt('from');
if (from && !dir && args.includes('--drive')) dir = `data/weeks/${from}`;
if (!dir || !from) {
  console.error('Usage: npm run week -- <folder> --from YYYY-MM-DD [--to YYYY-MM-DD]');
  process.exit(1);
}
const to = opt('to') ?? addDays(from, 6);
const laborFile = opt('labor') ?? 'data/labor.json';
const labor = await readFile(laborFile, 'utf8').then((t) => JSON.parse(t) as LaborConfig, () => undefined);
if (args.includes('--drive')) {
  const keyFile = opt('key') ?? 'data/google-service-account.json';
  const sa = await readFile(keyFile, 'utf8').then((t) => JSON.parse(t) as ServiceAccount, () => {
    console.error(`No Google key file at ${keyFile}. See "Reading from Google Drive" in the README.`); process.exit(1);
  });
  const r = await downloadWeek(sa, from, dir);
  if (!r.folderFound) { console.error(`No Drive folder for the week of ${from} yet.`); process.exit(1); }
  console.log(`Drive: ${r.downloaded.length} downloaded, ${r.skipped.length} already here.`);
}
const week = await readWeekFolder(dir, from, to, { labor });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : word.endsWith('ch') ? 'es' : 's'}`;
const money = (c: number | undefined) => (c === undefined ? 'missing' : formatCents(c));

console.log(`Week ${from} to ${to}: read ${week.filesRead.length} files\n`);
for (const s of week.stores) {
  console.log(`${s.store}  ${s.name}`);
  console.log(`  Focus net sales   ${money(s.focusCents)}   (last year ${money(s.focusLastYearCents)})`);
  console.log(`  Sygma             ${s.sygmaInvoices.length ? `${formatCents(s.sygmaCents)}  (${plural(s.sygmaInvoices.length, 'invoice')})` : 'missing'}`);
  if (s.brands.includes('WP')) console.log(`  PFG               ${s.pfgInvoices.length ? `${formatCents(s.pfgCents)}  (${plural(s.pfgInvoices.length, 'invoice')})` : 'missing'}`);
  console.log(`  Card deposits     ${s.cardBatches ? `${formatCents(s.cardDepositedCents)}  (${plural(s.cardBatches, 'batch')})` : 'missing'}`);
  for (const p of s.platforms) {
    const extra = [p.orders !== undefined ? plural(p.orders, 'order') : 'no order count',
      p.netPayoutCents !== undefined ? `payout ${formatCents(p.netPayoutCents)}, fees ${p.feePct}%` : ''].filter(Boolean).join(', ');
    console.log(`  ${`${p.platform} ${p.brand}`.padEnd(18)}${formatCents(p.salesCents)}  (${extra}; ${p.days.length ? p.days.join(', ') : 'date from file name'})`);
  }
  if (s.toastWeek) console.log(`  Toast (weekly)    ${formatCents(s.toastWeek.netSalesCents)}  (week before ${formatCents(s.toastWeek.priorWeekNetSalesCents)})`);
  for (const e of s.ezcater) console.log(`  ezCater payout    ${formatCents(e.totalDueCents)} on ${e.sentOn}  (${plural(e.orders, 'order')}, food ${formatCents(e.foodCents)}, fees ${formatCents(-e.feesCents)})`);
  if (s.olo.length) {
    const by = new Map<string, [number, number]>();
    for (const p of s.olo) { const c = by.get(p.provider) ?? [0, 0]; by.set(p.provider, [c[0] + p.orders, c[1] + p.subtotalCents]); }
    console.log(`  Olo orders        ${[...by].map(([k, [n, c]]) => `${k} ${n} (${formatCents(c)})`).join(', ')}`);
  }
  if (s.labor) console.log(`  Labor (payroll)   ${formatCents(s.labor.laborCents)}  (${s.labor.lines.length} lines, ${(s.labor.lines.reduce((a, l) => a + l.centiHours, 0) / 100).toFixed(2)} hours)`);
  console.log(`  Weekly reports    ${s.checklist.map((c) => `${c.received ? '✓' : '·'} ${c.item}`).join('   ')}`);
  const g = s.channels;
  const mark = { ok: '✓', missing: '·', zero: '0', negative: '−' } as const;
  console.log(`  Daily channels    ${g.days.map((d) => d.slice(8)).join(' ')}`);
  for (const c of g.channels) console.log(`    ${c.padEnd(16)}${g.cells[c].map((x) => ` ${mark[x]}`).join(' ')}`);
  console.log('');
}
console.log('Legend: ✓ report with sales · no report  0 $0 sales  − negative\n');
console.log(`Flags (${week.flags.length}):`);
for (const f of week.flags) console.log(`  [${f.severity}] ${f.message}`);

if (args.includes('--report')) {
  for (const s of week.stores) {
    const d = draftStoreWeek(s, from, to);
    if (d.result.netSalesCents === 0 && d.input.foodCost.sygmaCents === 0 && d.input.foodCost.pfgCents === 0 && !s.labor) continue;
    console.log(`\n${'-'.repeat(50)}\n${d.text}`);
    if (s.labor) console.log(`\nLabor detail:\n  ${laborDetail(s.labor).join('\n  ')}`);
    if (d.missing.length) console.log(`\nStill needed: ${d.missing.join(', ')}`);
  }
}

if (args.includes('--save')) {
  const file = opt('memory') ?? 'data/ap-memory.json';
  let memory = await loadMemory(file);
  const trends = [];
  for (const s of week.stores) {
    const d = draftStoreWeek(s, from, to);
    if (d.result.netSalesCents === 0 && d.input.foodCost.sygmaCents === 0 && d.input.foodCost.pfgCents === 0) continue;
    const rec = weekRecord(s.store, from, to, d.input, d.result, d.missing, week.flags);
    trends.push(...weekTrends(memory, rec));
    memory = remember(memory, rec);
  }
  await saveMemory(file, memory);
  week.flags.push(...trends);
  console.log(`\nSaved to AP memory (${file}). Trends (${trends.length}):`);
  for (const f of trends) console.log(`  [${f.severity}] ${f.message}`);
  if (!trends.length) console.log('  Nothing unusual compared with past weeks.');
}

if (args.includes('--brief')) {
  // Bill reminders for today join the briefing when data/bills.json exists.
  const book = await readFile(opt('bills') ?? 'data/bills.json', 'utf8').then((t) => JSON.parse(t) as BillBook, () => undefined);
  if (book) week.flags.push(...billAlerts(billsOf(book), book.payments ?? [], new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())));
  console.log(`\n${'-'.repeat(50)}\nAP briefing\n`);
  console.log(buildBriefing(`Week of ${shortDate(from)} to ${shortDate(to)}`, week.flags).spoken);
}
