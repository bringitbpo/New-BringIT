// Runs the Apps Script in a sandbox with fake Gmail and Drive, to check it saves, sorts and labels correctly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../gmail/ap-inbox.gs', import.meta.url), 'utf8');

function fakeGoogle() {
  const folders = new Map<string, Map<string, string>>(); // path -> files
  const folder = (path: string): any => {
    if (!folders.has(path)) folders.set(path, new Map());
    const files = folders.get(path)!;
    const iter = (xs: any[]) => ({ hasNext: () => xs.length > 0, next: () => xs.shift() });
    const fileObj = (name: string) => ({ getSize: () => Buffer.byteLength(files.get(name)!), getBlob: () => ({ getDataAsString: () => files.get(name)! }),
      setContent: (c: string) => files.set(name, c) });
    return {
      getFoldersByName: (n: string) => iter(folders.has(`${path}/${n}`) ? [folder(`${path}/${n}`)] : []),
      createFolder: (n: string) => folder(`${path}/${n}`),
      getFilesByName: (n: string) => iter(files.has(n) ? [fileObj(n)] : []),
      createFile: (b: any, content?: string) => { if (typeof b === 'string') files.set(b, content!); else files.set(b.name, b.data); },
    };
  };
  const blob = (name: string, data: string) => { const b: any = { name, data, getName: () => b.name, getBytes: () => Buffer.from(b.data),
    setName: (n: string) => { b.name = n; return b; } }; return b; };
  const msg = (date: string, subject: string, atts: [string, string][]) => ({
    getDate: () => new Date(date), getFrom: () => 'store@example.com', getSubject: () => subject,
    getAttachments: () => atts.map(([n, d]) => ({ getName: () => n, copyBlob: () => blob(n, d) })),
  });
  const labeled: string[] = [];
  const threads = [
    { getMessages: () => [msg('2026-12-01T14:00:00Z', 'DoorDash daily', [['BT_DD_SALES_REPORT 30-NOV.csv', 'a,b'], ['logo.png', 'x']])], addLabel: () => labeled.push('t1') },
    { getMessages: () => [msg('2026-12-07T14:00:00Z', 'Weekly', [['Week.xlsx', 'one']]), msg('2026-12-07T15:00:00Z', 'Weekly again', [['Week.xlsx', 'one'], ['Week.xlsx', 'two!']])], addLabel: () => labeled.push('t2') },
  ];
  const google = {
    DriveApp: { getRootFolder: () => folder('') },
    GmailApp: { search: () => threads, getUserLabelByName: () => null, createLabel: (n: string) => ({ n }) },
    Utilities: { formatDate: (d: Date, _tz: string, f: string) => { const ny = new Date(d.getTime() - 5 * 3600_000).toISOString(); return f === 'yyyy-MM-dd' ? ny.slice(0, 10) : `${ny.slice(0, 10)} ${ny.slice(11, 16)}`; } },
    Logger: { log: () => {} },
  };
  return { google, folders, labeled };
}

test('week folder is the Monday of the day before the email', () => {
  const ctx: any = {};
  vm.runInNewContext(code, ctx);
  assert.equal(ctx.apWeekStart('2026-12-07'), '2026-11-30'); // Monday email = Sunday report
  assert.equal(ctx.apWeekStart('2026-12-01'), '2026-11-30');
  assert.equal(ctx.apWeekStart('2026-11-30'), '2026-11-23');
  assert.equal(ctx.apSafeName('a/b:c?.csv'), 'a_b_c_.csv');
});

test('saves report attachments by week, skips repeats and images, logs and labels', () => {
  const { google, folders, labeled } = fakeGoogle();
  const ctx: any = { ...google };
  vm.runInNewContext(code, ctx);
  assert.equal(ctx.apSaveReports(), 3);
  const wk = folders.get('/Project AP - Reports/2026-11-30')!;
  assert.deepEqual([...wk.keys()].sort(), ['BT_DD_SALES_REPORT 30-NOV.csv', 'Week (2).xlsx', 'Week.xlsx', '_received.csv']);
  assert.equal(wk.get('_received.csv')!.trim().split('\n').length, 4);
  assert.deepEqual(labeled, ['t1', 't2']);
});
