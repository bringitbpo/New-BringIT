// Drive reader against a fake Google API: checks the sign-in token, folder lookup and downloads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadWeek, type Fetch } from '../src/drive/drive.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = { client_email: 'ap-reader@example.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };

function fakeGoogle(files: Record<string, string>, weekExists = true) {
  const calls: string[] = [];
  const ok = (body: unknown, raw?: string) => ({ ok: true, status: 200, json: async () => body, text: async () => raw ?? '',
    arrayBuffer: async () => { const b = Buffer.from(raw ?? ''); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } });
  const fetchFn: Fetch = async (url, init) => {
    calls.push(url);
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const jwt = new URLSearchParams(init!.body!).get('assertion')!.split('.');
      const valid = createVerify('RSA-SHA256').update(`${jwt[0]}.${jwt[1]}`).verify(publicKey, Buffer.from(jwt[2], 'base64url'));
      const claims = JSON.parse(Buffer.from(jwt[1], 'base64url').toString());
      assert.ok(valid);
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/drive.readonly');
      return ok({ access_token: 'tok' });
    }
    assert.equal(init?.headers?.Authorization, 'Bearer tok');
    const u = new URL(url);
    if (u.searchParams.get('alt') === 'media') return ok(null, files[decodeURIComponent(u.pathname.split('/').pop()!)]);
    const q = u.searchParams.get('q')!;
    if (q.startsWith("name = 'Project AP - Reports'")) return ok({ files: [{ id: 'root', name: 'Project AP - Reports', mimeType: 'application/vnd.google-apps.folder' }] });
    if (q.startsWith("name = '2026-11-30'")) { assert.match(q, /'root' in parents/); return ok({ files: weekExists ? [{ id: 'wk', name: '2026-11-30', mimeType: 'application/vnd.google-apps.folder' }] : [] }); }
    if (q.startsWith("'wk' in parents")) return ok({ files: [
      ...Object.entries(files).map(([name, d]) => ({ id: name, name, mimeType: 'text/csv', size: String(Buffer.byteLength(d)) })),
      { id: 'sheet', name: 'Notes', mimeType: 'application/vnd.google-apps.spreadsheet' }] });
    throw new Error(`unexpected ${url}`);
  };
  return { fetchFn, calls };
}

test('downloads the week folder, skips Google Docs and files already downloaded', async () => {
  const dest = await mkdtemp(join(tmpdir(), 'ap-drive-'));
  const files = { 'BT_DD_SALES_REPORT 1-DEC.csv': 'a,b\n1,2\n', '_received.csv': '"received"\n' };
  const g = fakeGoogle(files);
  const r = await downloadWeek(sa, '2026-11-30', dest, { fetchFn: g.fetchFn });
  assert.deepEqual(r.downloaded.sort(), ['BT_DD_SALES_REPORT 1-DEC.csv', '_received.csv']);
  assert.deepEqual((await readdir(dest)).sort(), ['BT_DD_SALES_REPORT 1-DEC.csv', '_received.csv']);
  assert.equal(await readFile(join(dest, 'BT_DD_SALES_REPORT 1-DEC.csv'), 'utf8'), 'a,b\n1,2\n');
  const again = await downloadWeek(sa, '2026-11-30', dest, { fetchFn: fakeGoogle(files).fetchFn });
  assert.deepEqual([again.downloaded, again.skipped], [['_received.csv'], ['BT_DD_SALES_REPORT 1-DEC.csv']]); // the log is always refreshed
});

test('a week with no folder yet is reported, not an error', async () => {
  const r = await downloadWeek(sa, '2026-11-30', await mkdtemp(join(tmpdir(), 'ap-drive-')), { fetchFn: fakeGoogle({}, false).fetchFn });
  assert.deepEqual(r, { folderFound: false, downloaded: [], skipped: [] });
});
