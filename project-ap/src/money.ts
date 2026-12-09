// All money is stored as whole cents (integers) so math never has rounding errors.

export type Cents = number;

/** "$1,234.56", "1234.5", "-$3" -> cents. Throws on anything that isn't a clear amount. */
export function toCents(input: string | number): Cents {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error(`Not an amount: ${input}`);
    return Math.round(input * 100);
  }
  const cleaned = input.trim().replace(/[$,\s]/g, '');
  const negative = /^\(.*\)$/.test(cleaned) || cleaned.startsWith('-');
  const digits = cleaned.replace(/[()\-]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(digits)) throw new Error(`Not an amount: "${input}"`);
  const [whole, frac = ''] = digits.split('.');
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return negative ? -cents : cents;
}

/** 7000 -> "$70.00", -250 -> "-$2.50" */
export function formatCents(cents: Cents): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, '0')}`;
}

export function sumCents(values: Cents[]): Cents {
  return values.reduce((a, b) => a + b, 0);
}

/** Spreadsheet/CSV cell -> cents. Accepts numbers, "1,234.56", "$5", "-2.25", "0E0". Blank or "NULL" -> 0. */
export function cellCents(v: unknown): Cents {
  if (typeof v === 'number') return Math.round(v * 100);
  const s = String(v ?? '').trim().replace(/[$,]/g, '');
  if (s === '' || s.toUpperCase() === 'NULL') return 0;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Not an amount: "${String(v)}"`);
  return Math.round(n * 100);
}
