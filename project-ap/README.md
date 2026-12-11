# Project AP - Alan Peter

BringIT's operations assistant ("AP"). This folder is AP's backend only: separate from the website
(the website build doesn't use it) and not connected to the Ops platform yet.

Full plan: https://claude.ai/artifact/TtAzj9X2uoWZsTyLuKzNaE

## Setup
- Node 22.18 or newer
- `pdftotext` for PDF reports (free): `apt-get install poppler-utils` (Mac: `brew install poppler`)

```
cd project-ap
npm install
npm test
npm run week -- "<week folder>" --from 2026-11-30
```

`npm run week` reads one week's folder of reports and prints, per store, what AP found, a day-by-day channel grid
and every flag. Add `--report` for each store's weekly report draft.
Add `--save` to keep each store's results in AP memory (`data/ap-memory.json`, not committed; `--memory <file>` to
change it). AP then compares the week with the store's last 4 weeks and flags:
- net sales 15% or more below the average
- food cost % or labor % up 3 points or more
- the same problem flagged 3 weeks in a row

Numbers that were missing that week are left out of the comparison.

Add `--brief` for AP's briefing: a short summary written to be read out loud, urgent items first, each with what
to do next (`src/briefing.ts`). Focus card sales are also checked against the week's Shift4 batches.

### More reports AP reads
| File | What AP uses it for |
|---|---|
| `OLO_<store>_..._Itemized_Orders.xlsx` | Website and app orders (the Olo channel) per day. Its Uber, DoorDash and Grubhub orders are checked against each platform report for the same day. |
| `ezCater_Financial_Report_....xlsx` | ezCater payouts by payout date: orders, food total, fees, payout math. Not in the daily grid (catering is occasional). |
| `TOAST_WTZS-<id>_SALES_REPORT_....xlsx` | Wetzel's net sales per day for a Monday-to-Sunday week. "Prior period" is the week before, not last year. |
| `FOCUS_..._payrollreport.xlsx` | Labor cost (`src/labor-payroll.ts`). Employee ID numbers in the report are never read. |
| `Shift4_<store>_..._deposits.xls` | Same as the Shift4 deposit report. A batch sent in two files is counted once. |

**Labor needs the staff list** at `data/labor.json` (not committed: it holds names and pay rates). Per store:
```json
{ "BT": {
    "employees": [{ "name": "Doe, Jane", "type": "payroll", "rateCents": 1700, "aliases": ["Jane D."] },
                  { "name": "Roe, Sam", "type": "cash", "rateCents": 1900, "otAtStraightRate": false }],
    "flatManagers": [{ "name": "Boss, Ann", "weeklyCents": 110000 }],
    "exclude": ["Name To Leave Out"],
    "extra": { "label": "Extra", "cents": 50000 },
    "fallback": { "type": "payroll", "rateCents": 1700 } } }
```
Focus gives the hours; pay comes from the list. Payroll: up to 40 h x rate, over 40 h x rate x 1.5 (x 1 when
`otAtStraightRate`). Cash: all hours x rate. NY stores: each day over 10.00 hours adds 1 hour at the person's rate
(cash and payroll). Flat managers: weekly pay every week, hours ignored. Extra is added on top, and labor % is also
shown without it. Names match regardless of capitals and word order. A name not on the list is priced with
`fallback` as "possible pay", flagged, and listed under "Still needed" until confirmed.

## How it works
1. **Read** each file (`src/ingest/`): CSV, Excel (.xls files that are really .xlsx), PDF via pdftotext.
2. **Parse** each report type (`src/parsers/`). A changed layout stops with an error; AP never guesses.
3. **Check** (`src/*.ts`) and raise flags (urgent / important / info) in plain English.

AI only reads documents. All math is plain code, in whole cents. Only agent-confirmed numbers are used.

## Reports AP reads
File names start with the store code: BT Bartow, TB Turnbull, HB Howard Beach, ST Smithtown, WD Waldorf (`src/config/stores.ts`).

| Report | File name | Parser |
| --- | --- | --- |
| DoorDash orders (CSV) | `BT_DD_SALES_REPORT 1-DEC.csv` | `parsers/doordash.ts` |
| Uber Eats sales (CSV, store or item summary) | `BT_UE_SALES_REPORT 2-DEC.csv` | `parsers/ubereats.ts` |
| Grubhub transactions with payouts (CSV) | `TB_GH_SALES_REPORT_2-DEC.csv` | `parsers/grubhub.ts` |
| Shift4 card deposits (Excel) | `BT_SHIFT4_DEPOSIT_REPORT 1-2 DEC.xls` | `parsers/shift4.ts` |
| Sygma invoices (Excel) | `BT_SYGMA_Food_Cost 30-Nov to 6-Dec.xls` | `parsers/sygma.ts` |
| PFG invoice (PDF) | `TB_PFG_Food_Cost 30-Nov to 6-Dec.pdf` | `parsers/pfg.ts` |
| Focus Daily Sales Report (CSV, any date range) | `FOCUS_TB_31OCT_TO_30NOV_dailysales.csv` | `parsers/focus-daily.ts` |
| Toast Sales Summary (CSV, any date range) | `Toast_TB_SalesSummary_2026-11-01_2026-11-30All_data.csv` | `parsers/toast-summary.ts` |
| Focus Net Sales by Concept (PDF) | `30-Nov to 6- Dec 2026 Net_Sales_By_Concept.pdf` | `parsers/focus.ts` |

## Checks
| File | What it checks |
| --- | --- |
| `cash-reconciliation.ts` | Cash sales vs. paid-outs vs. receipts vs. deposit slips |
| `card-deposits.ts` | Shift4: a batch every day (spots late or combined batches), slow deposits, duplicates, vs. POS card sales |
| `third-party.ts` | Cancellations, missing/incorrect orders, error charges, promotions, fee %, platform vs. POS sales |
| `daily-channels.ts` | Every store, every day: each revenue channel has a report and positive sales |
| `pos-checks.ts` | Focus: net cash math, paid-out categories, cash deposit entered / over-short, Wetzel's items rung in Focus. Toast: payments add up, unpaid orders, deposit entered / over-short, voids. Both reports must cover the same dates |
| `paid-outs.ts` | Paid-out vouchers vs. receipts: missing receipts, card-paid receipts, self-approved; food cash for the weekly report |
| `weekly-draft.ts` | Fills each store's weekly report from the week's files and lists what's still missing |
| `labor.ts` | Weekly labor cost: cash vs. payroll, 1.5x overtime over 40h, NY extra hour for days over 10h |
| `store-weekly-report.ts` | Fahad's weekly report: Focus/Toast sales, CSC/WP food cost %, labor % |
| `bills.ts` | Bill reminders and unpaid bills |
| `expected-reports.ts` | Reports that didn't arrive on time |
| `intake/week-folder.ts` | Reads a week's folder, checks file names vs. contents, runs the checks above |

## Revenue channels
- In-store: Focus (Cold Stone POS: cash, tips, payouts, register balance), Shift4 (in-store card payments), Toast (Wetzel's POS, BT and TB only)
- Online: DoorDash, Uber Eats, Grubhub, EZCater, Olo (official Cold Stone / Wetzel's website orders)

## Rules from Fahad
- Food cost = everything paid on a food invoice (tax, fuel surcharges, deposits, minimum-order fees included).
- Cold Stone (CSC) food cost % uses Focus sales; Wetzel's (WP) uses Toast sales.
- Focus net sales = "Net Sales" in the Focus Daily Sales Report; Toast net sales = "Net sales" in the Toast Sales Summary.
  These are preferred over the Net Sales by Concept PDF. Food cost cash = Focus paid-outs in Groceries + Pickup Cash.
- Daily: every channel must have numbers and they must be positive. Platform vs. POS sales matching is not needed.
- Labor: cash employees get their hourly rate for every hour (no overtime premium). Payroll employees get 1.5x over
  40 hours a week, and in NY stores (BT, TB, HB, ST) one extra hour for each day worked over 10 hours.
  The extra hour is paid at the employee's own rate and is not overtime. Overtime hours will come from the labor report.

## Tests
Tests use made-up files with the same layout as the real reports (`tests/fixtures/`). No real store or customer data is stored here.

## AP inbox (Gmail)
`gmail/ap-inbox.gs` is a free Google Apps Script for the AP inbox. Every hour it saves new report attachments
(CSV, Excel, PDF) to Google Drive under `Project AP - Reports/<Monday of the week>/`, logs each file in that week's
`_received.csv`, and labels the email `AP/Saved`. Install steps are at the top of the file. Tested with fake
Gmail/Drive in `tests/gmail-script.test.ts`.

## Bills
Your recurring bills go in `data/bills.json` (copy `bills.example.json`). For each: `id`, `name`, `store` (optional),
`frequency` (weekly, monthly, yearly), `dueDay` (weekly: 0 = Sunday; monthly/yearly: day of month), `dueMonth`
(yearly), and `amountCents` for a fixed amount or `lastAmountCents` for a bill that changes.
```bash
npm run bills                                              # reminders + next 30 days
npm run bills -- --paid insurance-bt 2026-12-16 412.50     # record a payment
```
AP reminds 4 and 2 days before each due date and on the day, flags a bill with no payment 3 days after it was due,
and adds the reminders to the `--brief` briefing. A changing bill remembers its last payment as the next estimate.

## Reading from Google Drive
`npm run week -- --drive --from 2026-11-30 --report` downloads `Project AP - Reports/2026-11-30/` from Drive into
`data/weeks/2026-11-30/` and runs the weekly check on it (`src/drive/drive.ts`, read-only, no extra packages).

One-time setup (free), signed in as the AP inbox:
1. console.cloud.google.com > create a project "Project AP" > APIs & Services > Library > enable **Google Drive API**.
2. IAM & Admin > Service Accounts > Create service account "ap-reader" (no roles needed).
3. Open it > Keys > Add key > JSON. Save the file as `data/google-service-account.json` (never commit it).
4. In Drive, share the **Project AP - Reports** folder with the service account's email, as **Viewer**.
