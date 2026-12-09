import type { Cents } from '../money.ts';
import type { ISODate } from '../dates.ts';
import type { Flag } from '../flags.ts';

export type Platform = 'DoorDash' | 'Uber Eats' | 'Grubhub' | 'EZCater' | 'Olo';
export type Brand = 'CSC' | 'WP';

/** One platform's sales for one store and brand on one day. */
export interface PlatformDay {
  platform: Platform;
  /** Store code, or undefined when the report doesn't say which store. */
  store?: string;
  brand: Brand;
  date?: ISODate;
  /** Food sales before tax, fees and tips (the platform's "subtotal" / "sales"). */
  salesCents: Cents;
  /** undefined when the report doesn't give an order count. */
  orders?: number;
  /** Only when the report has payout detail (Grubhub). */
  /** Platform fees: commission, delivery commission, processing (negative). */
  feesCents?: Cents;
  /** Promotions/loyalty the store paid for (negative). */
  promoCents?: Cents;
  /** Sales tax the platform kept to pay the state (negative). Not a fee. */
  taxWithheldCents?: Cents;
  netPayoutCents?: Cents;
  cancelledOrders?: number;
  problemOrders?: number;
  errorChargeCents?: Cents;
}

export interface ParseResult<T> {
  data: T;
  flags: Flag[];
}
