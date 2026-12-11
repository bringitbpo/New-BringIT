// Reads the AP inbox's Drive folder ("Project AP - Reports/<Monday>/") so the weekly check runs without anyone
// sending files. Uses a Google service account (free): share the "Project AP - Reports" folder with the service
// account's email as Viewer, and save its key file as data/google-service-account.json (never committed).
// Read-only access. No extra packages: the sign-in token is made with Node's own crypto.

import { createSign } from 'node:crypto';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<any>; arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string> }>;

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** A signed JWT exchanged for a 1-hour access token. */
export async function accessToken(sa: ServiceAccount, fetchFn: Fetch, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const tokenUri = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 }));
  const signature = createSign('RSA-SHA256').update(`${head}.${claims}`).sign(sa.private_key);
  const res = await fetchFn(tokenUri, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64url(signature)}` }).toString(),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status}): ${await res.text()}`);
  return (await res.json()).access_token as string;
}

export interface DriveFile { id: string; name: string; mimeType: string; size?: string }

const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

async function list(token: string, fetchFn: Fetch, q: string): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let page: string | undefined;
  do {
    const params = new URLSearchParams({ q, fields: 'nextPageToken,files(id,name,mimeType,size)', pageSize: '1000',
      supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(page ? { pageToken: page } : {}) });
    const res = await fetchFn(`${API}?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Drive list failed (${res.status}): ${await res.text()}`);
    const body = await res.json();
    out.push(...(body.files ?? []));
    page = body.nextPageToken;
  } while (page);
  return out;
}

async function folder(token: string, fetchFn: Fetch, name: string, parent?: string): Promise<DriveFile | undefined> {
  const q = `name = ${quote(name)} and mimeType = '${FOLDER}' and trashed = false${parent ? ` and ${quote(parent)} in parents` : ''}`;
  const found = await list(token, fetchFn, q);
  if (found.length > 1) throw new Error(`More than one Drive folder named "${name}". Rename or remove the extra one.`);
  return found[0];
}

export interface DownloadResult { folderFound: boolean; downloaded: string[]; skipped: string[] }

/** Copies "<root>/<week>/" from Drive into `dest`. Files already there with the same size are skipped. */
export async function downloadWeek(sa: ServiceAccount, week: string, dest: string,
  options: { root?: string; fetchFn?: Fetch } = {}): Promise<DownloadResult> {
  const fetchFn = options.fetchFn ?? (fetch as unknown as Fetch);
  const rootName = options.root ?? 'Project AP - Reports';
  const token = await accessToken(sa, fetchFn);
  const root = await folder(token, fetchFn, rootName);
  if (!root) throw new Error(`Drive folder "${rootName}" not found. Share it with ${sa.client_email} (Viewer).`);
  const wk = await folder(token, fetchFn, week, root.id);
  const result: DownloadResult = { folderFound: !!wk, downloaded: [], skipped: [] };
  if (!wk) return result;
  await mkdir(dest, { recursive: true });
  for (const f of await list(token, fetchFn, `${quote(wk.id)} in parents and trashed = false`)) {
    if (f.mimeType === FOLDER || f.mimeType.startsWith('application/vnd.google-apps')) continue; // Google Docs/Sheets aren't reports
    const path = join(dest, f.name.replace(/[\\/]/g, '_'));
    const have = await stat(path).catch(() => undefined);
    if (have && f.size !== undefined && have.size === Number(f.size) && f.name !== '_received.csv') { result.skipped.push(f.name); continue; }
    const res = await fetchFn(`${API}/${encodeURIComponent(f.id)}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Couldn't download "${f.name}" (${res.status}).`);
    await writeFile(path, Buffer.from(await res.arrayBuffer()));
    result.downloaded.push(f.name);
  }
  return result;
}
