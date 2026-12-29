/**
 * Electron main process. Owns the database, the session token and all native dialogs.
 * The renderer gets exactly one bridge: `hrms.call(channel, args)`, checked against CHANNELS.
 */
import { app, BrowserWindow, dialog, ipcMain, session, shell, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { startDailyAt } from './scheduler';
import { openDatabase } from '../src/infrastructure/db/client';
import { createApplication, type Application } from '../src/application';
import { type Actor } from '../src/application/context';
import { DomainError } from '../src/domain/errors';
import { CHANNELS, type CallContext } from './channels';
import { applyPendingRestore, missedDates } from './bootstrap';
import { initUpdater } from './updater';
import { LoginInput, SetupInput } from '../src/shared/schemas';

// Tests point the app at a throwaway profile. Never set in a normal install.
if (process.env.HRMS_USER_DATA) app.setPath('userData', process.env.HRMS_USER_DATA);

const isDev = !app.isPackaged;
const DEV_URL = process.env.VITE_DEV_SERVER_URL;

let application: Application | null = null;
let sessionToken: string | null = null;
let mainWindow: BrowserWindow | null = null;

const dataDir = app.getPath('userData');
const dbFile = path.join(dataDir, 'hrms.sqlite');
const backupDir = path.join(dataDir, 'backups');
const exportFontDir = app.isPackaged ? path.join(process.resourcesPath, 'fonts') : path.resolve(__dirname, '../../assets/fonts');

function allowedOrigin(): string {
  return DEV_URL ? new URL(DEV_URL).origin : 'file://';
}

/** Rejects IPC from anything other than our own renderer document. */
function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? '';
  if (!url.startsWith(allowedOrigin())) throw new DomainError('AUTH_FAILED', 'Untrusted sender');
}

function errorPayload(e: unknown) {
  if (e instanceof DomainError) return { ok: false as const, code: e.code, message: e.message, details: e.details ?? null };
  const message = e instanceof Error ? e.message : 'Unexpected error';
  console.error('[ipc]', e);
  return { ok: false as const, code: 'INTERNAL', message: 'Something went wrong. The action was not completed.', details: null };
}

function currentActor(): Actor {
  if (!application || !sessionToken) throw new DomainError('AUTH_FAILED', 'Please sign in');
  return application.auth.resolve(sessionToken);
}

async function nativeSave(defaultName: string, filters: { name: string; extensions: string[] }[]): Promise<string | null> {
  const r = await dialog.showSaveDialog(mainWindow!, { defaultPath: defaultName, filters });
  return r.canceled || !r.filePath ? null : r.filePath;
}

async function nativeDirectory(): Promise<string | null> {
  const r = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

async function nativeFile(filters: { name: string; extensions: string[] }[]) {
  const r = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile'], filters });
  return r.canceled || !r.filePaths[0] ? null : { name: path.basename(r.filePaths[0]), path: r.filePaths[0] };
}

function registerIpc(): void {
  ipcMain.handle('hrms:login', async (event, raw: unknown) => {
    try {
      assertTrustedSender(event);
      const app0 = requireApp();
      const input = LoginInput.parse(raw);
      const result = await app0.auth.login(input);
      sessionToken = result.token;
      return { ok: true, data: { mustChangePassword: result.mustChangePassword, actor: { username: result.actor.username, roles: result.actor.roles } } };
    } catch (e) {
      return errorPayload(e);
    }
  });

  ipcMain.handle('hrms:call', async (event, channel: unknown, args: unknown) => {
    try {
      assertTrustedSender(event);
      if (typeof channel !== 'string' || !Object.prototype.hasOwnProperty.call(CHANNELS, channel)) {
        throw new DomainError('VALIDATION', 'Unknown operation');
      }
      const app0 = requireApp();
      const actor = currentActor();
      const c: CallContext = {
        app: app0,
        actor,
        sessionToken: sessionToken!,
        saveFile: nativeSave,
        pickDirectory: nativeDirectory,
        pickFile: nativeFile,
        exportFontDir,
        dataDir,
        backupDir,
      };
      const data = await CHANNELS[channel]!(c, Array.isArray(args) ? args : []);
      return { ok: true, data: data ?? null };
    } catch (e) {
      return errorPayload(e);
    }
  });

  /** Tells the renderer whether the first-run administrator still has to be created. */
  ipcMain.handle('hrms:setupStatus', (event) => {
    try {
      assertTrustedSender(event);
      return { ok: true, data: { required: requireApp().auth.setupRequired() } };
    } catch (e) {
      return errorPayload(e);
    }
  });

  /** First-run setup: creates the administrator, then signs them in. Refused once any account exists. */
  ipcMain.handle('hrms:setup', async (event, raw: unknown) => {
    try {
      assertTrustedSender(event);
      const app0 = requireApp();
      const created = app0.auth.completeSetup(raw);
      const input = SetupInput.parse(raw);
      const result = await app0.auth.login({ username: created.username, password: input.password });
      sessionToken = result.token;
      return { ok: true, data: { mustChangePassword: false, actor: { username: result.actor.username, roles: result.actor.roles } } };
    } catch (e) {
      return errorPayload(e);
    }
  });

  ipcMain.handle('hrms:logout', (event) => {
    assertTrustedSender(event);
    if (application && sessionToken) application.auth.logout(sessionToken);
    sessionToken = null;
    return { ok: true };
  });
}

function requireApp(): Application {
  if (!application) throw new DomainError('INTERNAL' as never, 'Database is not ready');
  return application;
}

function runScheduledJobs(now: Date): void {
  if (!application) return;
  const today = application.ctx.today();
  const last = application.ctx.settings.get<{ date: string } | null>('lastJobRun', null)?.date ?? null;
  for (const d of missedDates(last, today)) application.attendance.runDailyJob(d);
  application.runJobs(today);
  void now;
}

function applySecurityHeaders(): void {
  const csp = isDev
    ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      devTools: isDev,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  if (DEV_URL) void mainWindow.loadURL(DEV_URL);
  else void mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function hardenWebContents(): void {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!url.startsWith(allowedOrigin())) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}

function boot(): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  const restore = applyPendingRestore(dataDir, dbFile);
  if (restore !== 'none') console.info(`[restore] ${restore}`);
  application = createApplication(openDatabase(dbFile));
  // Daily jobs: catch up on missed days at startup, then run at 00:05 local time.
  startDailyAt(0, 5, () => runScheduledJobs(new Date()));
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    applySecurityHeaders();
    hardenWebContents();
    registerIpc();
    boot();
    createWindow();
    initUpdater(dataDir, () => undefined);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => {
    application?.ctx.sqlite.close();
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', () => {
    if (application && sessionToken) application.auth.logout(sessionToken);
  });
}
