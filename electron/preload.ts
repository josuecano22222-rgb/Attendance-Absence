/**
 * Preload bridge. Sandboxed: may only import 'electron'. Exposes a narrow API on window.hrms.
 * No raw ipcRenderer, no Node globals, no channel names other than the ones listed here.
 */
import { contextBridge, ipcRenderer } from 'electron';

type Result = { ok: true; data: unknown } | { ok: false; code: string; message: string; details: unknown };

async function unwrap<T>(p: Promise<Result>): Promise<T> {
  const r = await p;
  if (r.ok) return r.data as T;
  const err = new Error(r.message) as Error & { code: string; details: unknown };
  err.code = r.code;
  err.details = r.details;
  throw err;
}

contextBridge.exposeInMainWorld('hrms', {
  login: (username: string, password: string) => unwrap<{ mustChangePassword: boolean; actor: { username: string; roles: string[] } }>(ipcRenderer.invoke('hrms:login', { username, password })),
  logout: () => unwrap<null>(ipcRenderer.invoke('hrms:logout')),
  setupStatus: () => unwrap<{ required: boolean }>(ipcRenderer.invoke('hrms:setupStatus')),
  setup: (input: { fullName: string; username: string; email?: string | null; password: string; confirmPassword: string }) =>
    unwrap<{ mustChangePassword: boolean; actor: { username: string; roles: string[] } }>(ipcRenderer.invoke('hrms:setup', input)),
  call: <T = unknown>(channel: string, ...args: unknown[]) => unwrap<T>(ipcRenderer.invoke('hrms:call', channel, args)),
});
