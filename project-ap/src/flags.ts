// A flag is anything AP wants a person to look at.

export type Severity = 'urgent' | 'important' | 'info';

export interface Flag {
  severity: Severity;
  /** Short machine code, e.g. "deposit_short", "receipt_missing". */
  code: string;
  store?: string;
  /** The plain-English sentence AP shows on screen and reads aloud. */
  message: string;
}
