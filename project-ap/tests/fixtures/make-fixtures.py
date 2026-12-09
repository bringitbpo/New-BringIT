# Builds the made-up spreadsheet fixtures used by the tests (same layout as the real reports, fake numbers).
# Run: python3 tests/fixtures/make-fixtures.py   (needs openpyxl)
import os, zipfile, openpyxl
here = os.path.dirname(os.path.abspath(__file__))
week = os.path.join(here, 'week')

# Shift4 deposit report (.xls name, .xlsx inside), Bartow merchant ID. Dec 4 missing; Dec 5 has two batches.
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Deposits'
ws.append(['Merchant ID', 'Reference Number', 'Amount', 'Deposit Date', 'Batch Date'])
for ref, amt, dep, batch in [('R1', 500.10, '12/02/2026', '12/01/2026'), ('R2', 600.20, '12/03/2026', '12/02/2026'),
                             ('R3', 700.30, '12/04/2026', '12/03/2026'), ('R4', 650.00, '12/06/2026', '12/05/2026'),
                             ('R5', 640.00, '12/06/2026', '12/05/2026'), ('R6', 800.00, '12/07/2026', '12/06/2026')]:
    ws.append(['0022686483', ref, amt, dep, batch])
ws.append(['Grand Total', None, 3890.60, None, None])
wb.save(os.path.join(week, 'BT_SHIFT4_DEPOSIT_REPORT 1-6 DEC.xls'))

# Sygma invoice detail with an "x:" namespace prefix, like the real export.
header = ['TransactionType','SYGMACustomerNumber','ReasonCode','InvoiceNumber','InvoiceDate','SYGMAItemNumber','UnitsOrdered',
          'UnitsShipped','UnitPrice','ExtendedPrice','SalesTax','BrokenCaseFlag','NetWeightOfCatchWeight','OriginalInvoiceNumber',
          'RequestForAdjustmentNumber','CustomerGLAccountCode','StoreArea','StoreNumber','CustomerPurchaseOrderNumber',
          'SYSCODistributionCenterID','ItemDescription','ItemUnitOfMeasure','ItemPackAndSize','ItemBrand']
lines = [['I', '1', 0, 1001, 46358, 1, 1, 1, 50.00, 50.00, 0] + ['']*6 + ['23812', '', 63, 'Ice Cream Mix', 'CS', '1', 'X'],
         ['I', '1', 0, 1001, 46358, 2, 1, 1, 10.00, 10.80, 0.80] + ['']*6 + ['23812', '', 63, 'Spoons', 'CS', '1', 'X'],
         ['I', '1', 0, 1001, 46358, 3, 0, 0, 8.50, 8.50, 0] + ['']*6 + ['23812', '', 63, 'Chgs For Fuel Surcharge', 'UN', '1', 'X'],
         ['I', '1', 0, 1002, 46362, 1, 2, 2, 25.00, 50.00, 0] + ['']*6 + ['23812', '', 63, 'Cones', 'CS', '1', 'X']]
strings = []
def s(v):
    if v not in strings: strings.append(v)
    return strings.index(v)
def col(i):
    out = ''
    i += 1
    while i: i, r = divmod(i - 1, 26); out = chr(65 + r) + out
    return out
rows = []
for r, vals in enumerate([header] + lines, start=1):
    cells = []
    for c, v in enumerate(vals):
        ref = f'{col(c)}{r}'
        if isinstance(v, str): cells.append(f'<x:c r="{ref}" t="s"><x:v>{s(v)}</x:v></x:c>')
        else: cells.append(f'<x:c r="{ref}"><x:v>{v}</x:v></x:c>')
    rows.append(f'<x:row r="{r}">{"".join(cells)}</x:row>')
ns = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
with zipfile.ZipFile(os.path.join(week, 'BT_SYGMA_Food_Cost 30-Nov to 6-Dec.xls'), 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    z.writestr('xl/workbook.xml', f'﻿<?xml version="1.0" encoding="utf-8"?><x:workbook {ns}><x:sheets><x:sheet name="Invoice Detail Download" sheetId="1" r:id="R1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" /></x:sheets></x:workbook>')
    z.writestr('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="worksheet" Target="/xl/worksheets/sheet.xml" Id="R1" /></Relationships>')
    z.writestr('xl/sharedStrings.xml', f'<?xml version="1.0"?><x:sst {ns}>' + ''.join(f'<x:si><x:t>{t.replace("&", "&amp;")}</x:t></x:si>' for t in strings) + '</x:sst>')
    z.writestr('xl/worksheets/sheet.xml', f'<?xml version="1.0"?><x:worksheet {ns}><x:sheetData>{"".join(rows)}</x:sheetData></x:worksheet>')
print('fixtures written')
