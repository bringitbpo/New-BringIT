# Project AP — Alan Peer

BringIT's operations assistant ("AP"). This folder is the backend core logic only.
It is separate from the website: the website build does not use it, and it is not connected to the Ops platform yet.

Full plan: https://claude.ai/artifact/TtAzj9X2uoWZsTyLuKzNaE

## What's built (Phase 0: core math)
| File | What it does |
| --- | --- |
| `src/cash-reconciliation.ts` | Cash sales vs. paid-outs vs. receipts vs. deposit slips. Flags short/over deposits, missing receipts, days with no deposit slip, overlapping slips. Unconfirmed photo values block a final answer. |
| `src/bills.ts` | Recurring bills (weekly, monthly, yearly). Reminders before the due date (default 4 and 2 days), overdue alerts. |
| `src/weekly-report.ts` | Total sales, orders, sales by channel, food purchases, food cost %, per store and all stores. |
| `src/expected-reports.ts` | Flags platform reports that didn't arrive by their due time. |
| `src/money.ts` | Money as whole cents, so there are no rounding errors. |

## Rules
- The AI only reads documents. All math is plain code.
- Only agent-confirmed numbers are used in calculations.

## Commands
Needs Node 22.18 or newer. No packages to install.

    cd project-ap
    npm test
