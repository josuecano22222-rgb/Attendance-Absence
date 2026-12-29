import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const electronState = vi.hoisted(() => ({ isPackaged: false }));
const updater = vi.hoisted(() => ({
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(async () => undefined),
  quitAndInstall: vi.fn(),
  on: vi.fn(),
  autoDownload: false,
  autoInstallOnAppQuit: false,
}));

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged;
    },
    getVersion: () => '9.9.9',
  },
}));
vi.mock('electron-updater', () => ({ autoUpdater: updater }));

import { initUpdater, updateStatus, installReadyUpdate } from '../../electron/updater';

describe('automatic updates', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-upd-'));
    delete process.env.HRMS_UPDATE_URL;
    electronState.isPackaged = false;
    vi.clearAllMocks();
  });
  afterEach(() => {
    delete process.env.HRMS_UPDATE_URL;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('stays disabled in development builds, even when a feed is configured', () => {
    process.env.HRMS_UPDATE_URL = 'https://updates.example.org/hrms';
    initUpdater(dir, () => undefined);
    expect(updateStatus()).toMatchObject({ state: 'disabled', currentVersion: '9.9.9' });
    expect(updater.setFeedURL).not.toHaveBeenCalled();
  });

  it('stays disabled in installed builds with no feed URL, and says so', () => {
    electronState.isPackaged = true;
    initUpdater(dir, () => undefined);
    expect(updateStatus().state).toBe('disabled');
    expect(updateStatus().message).toMatch(/no update server is configured/);
    expect(updater.setFeedURL).not.toHaveBeenCalled();
  });

  it('enables installed builds from the environment, and only over HTTPS from the config file', () => {
    electronState.isPackaged = true;
    fs.writeFileSync(path.join(dir, 'update-config.json'), JSON.stringify({ url: 'http://insecure.example.org/hrms' }));
    initUpdater(dir, () => undefined);
    expect(updateStatus().state).toBe('disabled');

    fs.writeFileSync(path.join(dir, 'update-config.json'), JSON.stringify({ url: 'https://updates.example.org/hrms' }));
    initUpdater(dir, () => undefined);
    expect(updater.setFeedURL).toHaveBeenCalledWith({ provider: 'generic', url: 'https://updates.example.org/hrms' });
    expect(updateStatus().state).toBe('idle');
    expect(updater.autoDownload).toBe(true);
  });

  it('refuses to install when no update is ready', () => {
    expect(installReadyUpdate()).toBe(false);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });
});
