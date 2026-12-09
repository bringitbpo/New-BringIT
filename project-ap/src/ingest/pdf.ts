// PDF text reader using `pdftotext -layout` (Poppler, free). Install: apt-get install poppler-utils
// (macOS: brew install poppler). Keeps the page layout, so columns are separated by 2+ spaces.
// Chosen over JavaScript PDF libraries because those dropped characters on the PFG invoice.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Each page's text as lines. */
export async function pdfLines(file: string): Promise<string[][]> {
  try {
    const { stdout } = await run('pdftotext', ['-layout', '-enc', 'UTF-8', file, '-'], { maxBuffer: 50 * 1024 * 1024 });
    return stdout.split('\f').filter((p) => p.trim() !== '').map((p) => p.split('\n').map((l) => l.trimEnd()));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('pdftotext is not installed. Install Poppler (apt-get install poppler-utils) to read PDF reports.');
    }
    throw err;
  }
}
