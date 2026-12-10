# Builds synthetic Olo, ezCater, Toast weekly and Focus payroll files in the same layouts as the real exports.
# Made-up names and numbers only. Run: python3 tests/fixtures/make-more-fixtures.py
import os, openpyxl
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'more')
os.makedirs(here, exist_ok=True)

def save(name, rows):
    wb = openpyxl.Workbook(); ws = wb.active
    for r in rows: ws.append(r)
    wb.save(os.path.join(here, name))

# Olo: website, app and third-party orders for HB (store 21328).
olo_h = ['Ref','Store Name','Order ID','Ordering Provider','External ID','POS Ref','Type','Time Placed','Time Wanted','Subtotal','Coupon','Delivery Charge','Tax','Tip','Total','Referrer']
def o(i, prov, when, sub): return [21328, 'Cold Stone Howard Beach', 1000 + i, prov, f'x{i}', i, 'Pickup', when, 'Immediate', sub, None, 0, 0, 0, sub, None]
save('OLO_HB_Week49_Itemized_Orders.xlsx', [olo_h,
  o(1, 'Uber', '12/1/2026 11:51:08 AM', 20.00), o(2, 'Uber', '12/1/2026 1:00:00 PM', 10.00),
  o(3, 'Cold Stone', '12/1/2026 2:00:00 PM', 30.00), o(4, 'Plein Air (Cold Stone) - Mobile Ordering', '12/1/2026 3:00:00 PM', 5.50),
  o(5, 'DoorDash', '12/2/2026 4:00:00 PM', 15.00), o(6, 'GrubHub', '12/2/2026 5:00:00 PM', 12.00)])

# ezCater: two payouts for ST (store 24100); the second one does not add up.
ez_h = ['Sent On','Method','Recipient Name','Recipient Address','Order Count','Food Total','Promotion','Delivery Fee','Commission','Sales Tax','Sales Tax Remitted by ezCater','Tip','Payment Transaction Fee','Marketplace Fees Tax','Adjustments','Discounts','Misc Fees','Preferred Partner Program','Rewards','Caterer Total Due']
save('ezCater_Financial_Report_All_Time.xlsx', [ez_h,
  ['12/02/26', 'ACH', 'Cold Stone Creamery #24100 (Smithtown)', '1 Main St', 1, 119.98, 0, 30, -21, 2.62, 0, 0, -4.56, 0, 0, 0, -30, 0, 0, 97.04],
  ['11/24/26', 'ACH', 'Cold Stone Creamery #24100 (Smithtown)', '1 Main St', 2, 199.98, 0, 60, -36, 22.74, 0, 0, -8.46, 0, 0, 0, -60, 0, 0, 170.00]])

# Toast weekly KPIs for Bartow's Wetzel's (S-937), days out of order like the real export.
t_h = ['DAY_OF_WEEK','NET_SALES','PRIOR_PERIOD_NET_SALES','GROSS_SALES','PRIOR_PERIOD_GROSS_SALES','TAX_AMOUNT','PRIOR_PERIOD_TAX_AMOUNT','GUEST_COUNT','PRIOR_PERIOD_GUEST_COUNT']
days = [('Sun', 100), ('Sat', 200), ('Fri', 0), ('Mon', 50.5), ('Wed', 25), ('Tue', 10), ('Thu', 14.5)]
save('TOAST_WTZS-937_SALES_REPORT_Week49.xlsx', [t_h] + [[d, v, 1, v, 1, 0, 0, 3, 3] for d, v in days] + [['WEEK_TO_DATE', 400, 7, 400, 7, 0, 0, 21, 21]])

# Focus payroll for TB (CSC-24076) Nov 30 - Dec 6. Columns as in the export: name/job D(3), date in F(5), date out I(8),
# hours R(17), rate T(19), pay V(21), overtime code X(23), total pay Y(24).
def row(**cells):
    r = [None] * 37
    for k, v in cells.items(): r[int(k[1:])] = v
    return r
d = lambda day: 46356 + day   # 46356 = 2026-11-30
P = [row(c12='Payroll Report for 11/30/2026 - 12/06/2026\ncreated at 12/8/2026'), row(c2='CSC-24076 S906'),
     row(c2='Job', c31='Declared Tips'), row(c5='Date In', c10='Time In', c14='Time Out', c15='Breaks', c17='Hours', c18='Rate', c21='Pay', c24='Total Pay')]
P += [row(c3='Doe, Jane', c5=' ID1: ', c8='   -  -    '),
      row(c3='Crew', c5=d(0) + 0.4, c8=d(0) + 0.9, c17=12, c19=20, c21=240, c24=240),
      row(c3='Crew', c5=d(1) + 0.4, c8=d(1) + 0.7, c17=8, c19=20, c21=160, c24=160),
      row(c3='Totals Doe, Jane', c17=20, c21=400, c24=400)]
P += [row(c3='Roe, Sam', c5=' ID1: ', c8='   -  -    '),
      row(c3='Crew', c5=d(0) + 0.3, c8=d(0) + 0.8, c17=10.5, c19=16, c21=168, c24=168),
      row(c17=2, c19=24, c21=48, c23='-W'),
      row(c3='Crew', c5=d(2) + 0.3, c8=d(2) + 0.8, c17=40, c19=16, c21=640, c23='-W', c24=640),
      row(c3='Totals Roe, Sam', c17=50.5, c21=856, c24=856)]
P += [row(c3='Boss, Ann', c5=' ID1: ', c8='   -  -    '),
      row(c3='Store Manager', c5=d(3) + 0.4, c8=d(3) + 0.5, c17=2.5, c19=0, c21=0, c24=0),
      row(c3='Totals Boss, Ann', c17=2.5, c21=0, c24=0)]
P += [row(c3='Order, Online', c5=' ID1: ', c8='   -  -    '),
      row(c3='Online Order', c5=d(0) + 0.5, c8=d(1) + 0.1, c17=14, c19=0, c21=0, c24=0, c26=99),
      row(c3='Totals Order, Online', c17=14, c21=0, c24=0)]
P += [row(c3='Grand Totals', c17=87, c21=1256, c24=1256)]
save('FOCUS_TB_Week49_payrollreport.xlsx', P)
print('more fixtures written')
