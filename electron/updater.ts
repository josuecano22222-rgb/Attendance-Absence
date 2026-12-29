/**
 * Automatic updates via electron-updater (generic HTTPS feed).
 * Enabled only for packaged builds that have an update feed URL, supplied either as the
 * HRMS_UPDATE_URL environment variable or as {"url": "..."} in update-config.json inside the app data folder.
 * Without a URL, updates stay off and the status says so. Nothing is contacted.
 */
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { autoUpdater } from 'electron-updater';

export type UpdateState = 'disabled' | 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'current' | 'error';
export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  availableVersion: string | null;
  message: string;
  checkedAt: string | null;
}

const OFF_MESSAGE = 'Automatic updates are off: no update server is configured.';
/** Created on first use so importing this module has no Electron side effects. */
let status: UpdateStatus | null = null;
let feedUrl: string | null = null;

function current(): UpdateStatus {
  if (!status) status = { state: 'disabled', currentVersion: app.getVersion(), availableVersion: null, message: OFF_MESSAGE, checkedAt: null };
  return status;
}

function readFeedUrl(dataDir: string): string | null {
  const fromEnv = process.env.HRMS_UPDATE_URL?.trim();
  if (fromEnv) return fromEnv;
  const file = path.join(dataDir, 'update-config.json');
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { url?: unknown };
    return typeof parsed.url === 'string' && /^https:\/\//.test(parsed.url) ? parsed.url : null;
  } catch {
    return null;
  }
}

function set(next: Partial<UpdateStatus>): void {
  status = { ...current(), ...next };
}

/** Wires the updater. Safe to call on every start; does nothing when updates are not configured. */
export function initUpdater(dataDir: string, onChange: (s: UpdateStatus) => void): void {
  feedUrl = readFeedUrl(dataDir);
  if (!app.isPackaged) {
    set({ state: 'disabled', message: 'Automatic updates run only in installed builds.' });
    return;
  }
  if (!feedUrl) {
    set({ state: 'disabled', message: OFF_MESSAGE });
    return;
  }
  autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => {
    set({ state: 'checking', message: 'Checking for updates…' });
    onChange(current());
  });
  autoUpdater.on('update-available', (info) => {
    set({ state: 'downloading', availableVersion: info.version, message: `Version ${info.version} is downloading.` });
    onChange(current());
  });
  autoUpdater.on('update-not-available', () => {
    set({ state: 'current', availableVersion: null, message: 'You have the latest version.', checkedAt: new Date().toISOString() });
    onChange(current());
  });
  autoUpdater.on('update-downloaded', (info) => {
    set({ state: 'ready', availableVersion: info.version, message: `Version ${info.version} is ready. It installs when you restart.`, checkedAt: new Date().toISOString() });
    onChange(current());
  });
  autoUpdater.on('error', (err) => {
    set({ state: 'error', message: `Update check failed: ${err.message}`, checkedAt: new Date().toISOString() });
    onChange(current());
  });
  set({ state: 'idle', message: 'Updates are enabled.' });
}

export function updateStatus(): UpdateStatus {
  return current();
}

/** Starts a check now. Resolves with the status after the check has begun (the result arrives via events). */
export async function checkForUpdates(): Promise<UpdateStatus> {
  if (current().state === 'disabled') return current();
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    set({ state: 'error', message: `Update check failed: ${err instanceof Error ? err.message : 'unknown error'}` });
  }
  return current();
}

/** Restarts and installs a downloaded update. Only valid when one is ready. */
export function installReadyUpdate(): boolean {
  if (current().state !== 'ready') return false;
  autoUpdater.quitAndInstall();
  return true;
}

export { feedUrl as configuredFeedUrl };
