import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../src/ingest/csv.ts';
import { excelDate } from '../src/ingest/xlsx.ts';
import { parseDoorDash } from '../src/parsers/doordash.ts';
import { parseUberEats } from '../src/parsers/ubereats.ts';
import { parseGrubhub } from '../src/parsers/grubhub.ts';
import { parseShift4 } from '../src/parsers/shift4.ts';
import { parseSygma } from '../src/parsers/sygma.ts';
import { parseFocusNetSales } from '../src/parsers/focus.ts';
import { parsePfg } from '../src/parsers/pfg.ts';

const fx = (name: string) => new URL(`./fixtures/week/${name}`, import.meta.url);

test('CSV: quotes, commas and line breaks inside quotes, BOM', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\n'), [['a', 'b'], ['x, y', 'say "hi"\nthere']]);
});

test('Excel dates: serial numbers and US dates', () => {
  assert.equal(excelDate(46358), '2026-12-02');
  assert.equal(excelDate('12/04/26'), '2026-12-04');
  assert.equal(excelDate('12/04/2026'), '2026-12-04');
});

test('DoorDash: sales exclude cancelled orders; problems and error charges counted', () => {
  const { data } = parseDoorDash(readFileSync(fx('BT_DD_SALES_REPORT 1-DEC.csv'), 'utf8'));
  assert.deepEqual(data, [{ platform: 'DoorDash', store: 'BT', brand: 'CSC', date: '2026-12-01', salesCents: 2716, orders: 2,
    cancelledOrders: 1, problemOrders: 1, errorChargeCents: 450 }]);
});

test('DoorDash: a changed layout is refused, not guessed', () => {
  assert.throws(() => parseDoorDash('Order ID,Store name\n1,x\n'), /layout changed/);
});

test('Uber Eats store summary: Cold Stone and Wetzel\'s split by brand', () => {
  const { data, flags } = parseUberEats(readFileSync(fx('BT_UE_SALES_REPORT 2-DEC.csv'), 'utf8'), '2026-12-02');
  assert.deepEqual(data.map((d) => [d.store, d.brand, d.salesCents, d.orders]), [['BT', 'CSC', 18794, 11], ['BT', 'WP', 3856, 1]]);
  assert.equal(flags.length, 0);
});

test('Uber Eats item breakdown: totals sales, uses the file name for the store, and flags it', () => {
  const { data, flags } = parseUberEats('﻿Item,Sales,Sales %Δ,Items Sold\nA,165.39999999999998,1,13\nB,70.2,,5\n', '2026-12-04', 'HB');
  assert.equal(data[0].salesCents, 23560);
  assert.equal(data[0].store, 'HB');
  assert.equal(data[0].orders, undefined);
  assert.equal(flags[0].code, 'ue_item_report');
});

test('Grubhub: fees, promotions and payout; flags an order whose payout math is off', () => {
  const { data, flags } = parseGrubhub(readFileSync(fx('BT_GH_SALES_REPORT_3-DEC.csv'), 'utf8'));
  assert.deepEqual(data.map((d) => [d.store, d.date, d.orders, d.salesCents, d.feesCents, d.promoCents, d.netPayoutCents]),
    [['BT', '2026-12-02', 2, 4246, -985, -500, 3043]]);
  assert.deepEqual(flags.map((f) => f.code), ['payout_math']);
});

test('Shift4: batches with dates; rows match the Grand Total', () => {
  const { data, flags } = parseShift4(readFileSync(fx('BT_SHIFT4_DEPOSIT_REPORT 1-6 DEC.xls')));
  assert.equal(data.length, 6);
  assert.deepEqual(data[0], { store: 'BT', merchantId: '0022686483', reference: 'R1', cents: 50010, batchDate: '2026-12-01', depositDate: '2026-12-02' });
  assert.equal(flags.length, 0);
});

test('Sygma: invoices total ExtendedPrice incl. tax and fuel surcharge (prefixed XML)', () => {
  const { data } = parseSygma(readFileSync(fx('BT_SYGMA_Food_Cost 30-Nov to 6-Dec.xls')));
  assert.deepEqual(data.map((i) => [i.store, i.invoiceNumber, i.date, i.totalCents, i.taxCents, i.lines]),
    [['BT', '1001', '2026-12-02', 6930, 80, 3], ['BT', '1002', '2026-12-06', 5000, 0, 1]]);
});

test('Focus net sales: per store, flags myFocus vs Cold Stone difference', () => {
  const lines = [
    '                             Net Sales',
    'Date         Primary Store   myFocus     Cold Stone          Baja Fresh',
    '11/30/2026   23812           12,176.09   23812   12,176.09',
    '11/30/2026   24076           13,569.05   24076   13,558.08',
    '             Totals          25,745.14           25,734.17',
  ];
  const { data, flags } = parseFocusNetSales(lines);
  assert.deepEqual(data.map((d) => [d.store, d.date, d.myFocusCents]), [['BT', '2026-11-30', 1217609], ['TB', '2026-11-30', 1356905]]);
  assert.deepEqual(flags.map((f) => [f.store, f.code]), [['TB', 'focus_concept_diff']]);
});

test('PFG invoice: number, date, store and totals block', () => {
  const page = [
    '                  DELIVER TO:                         BILL TO:              ROUTE  STOP  PAGE   DATE      INVOICE NO.',
    '        WETZEL PRETZELS TURNBULL           OUR CREAMERY BRONX, INC.      5P22   7     1      12/04/26  1720701',
    '        1957 TURNBULL AVENUE               1957 TURNBULL AVENUE',
    '   20    20    13    2    5         853.34          19.18                 872.52       Status Code',
    '                             SUB TOTAL       TAX        DEPOSITS        INVOICE TOTAL',
  ];
  const { data, flags } = parsePfg([page]);
  assert.deepEqual(data.map((i) => [i.store, i.invoiceNumber, i.date, i.totalCents, i.taxCents]), [['TB', '1720701', '2026-12-04', 87252, 1918]]);
  assert.equal(flags.length, 0);
});
