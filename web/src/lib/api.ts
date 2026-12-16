import { pb } from './pb';

export class ApiError extends Error {
  constructor(
    public status: number,
    public fields: Record<string, string>,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (pb.authStore.token) headers.Authorization = pb.authStore.token;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const fields: Record<string, string> = {};
    for (const e of json?.errors ?? []) fields[e.field] = e.msg;
    const msg = Object.values(fields)[0] ?? json?.message ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, fields, msg);
  }
  return json as T;
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => call<T>('POST', path, body),
  del: <T>(path: string) => call<T>('DELETE', path),
};
