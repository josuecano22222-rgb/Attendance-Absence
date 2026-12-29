/** Settings, notifications, timeline and comments, global search, backup/restore. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { type AppContext, type Actor } from '../context';
import { DomainError } from '../../domain/errors';
import { SettingsInput } from '../../shared/schemas';
import { DEFAULT_HR_SETTINGS, type HrSettings, loadHrSettings } from '../hr-settings';
import { appliedMigrationCount } from '../../infrastructure/db/client';
import { nowIso } from '../../infrastructure/repositories/base';
import { ENTITIES } from '../../domain/permissions';

export class SystemService {
  constructor(private readonly ctx: AppContext) {}

  // ---------- Settings ----------
  getSettings(actor: Actor): HrSettings & { timezone: string } {
    this.ctx.authorize(actor, 'settings', 'read');
    return { ...loadHrSettings(this.ctx), timezone: this.ctx.timezone() };
  }

  updateSettings(actor: Actor, raw: unknown): void {
    this.ctx.authorize(actor, 'settings', 'write');
    const v = SettingsInput.parse(raw);
    if (v.fullDayMinHours < v.halfDayMinHours) throw new DomainError('VALIDATION', 'Full-day hours must be at least half-day hours');
    this.ctx.db.transaction(() => {
      const before = loadHrSettings(this.ctx);
      const next: HrSettings = { ...DEFAULT_HR_SETTINGS, ...v, weeklyOffs: v.weeklyOffs as HrSettings['weeklyOffs'] };
      this.ctx.settings.set('hrSettings', next);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'update', entity: 'settings', entityId: 'hr', before, after: next });
    });
  }

  setTimezone(actor: Actor, tz: string): void {
    this.ctx.authorize(actor, 'settings', 'write');
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
    } catch {
      throw new DomainError('VALIDATION', `Unknown timezone "${tz}"`);
    }
    this.ctx.settings.set('timezone', tz);
  }

  // ---------- Notifications ----------
  notifications(actor: Actor) {
    return { items: this.ctx.notifications.forUser(actor.userId), unread: this.ctx.notifications.unreadCount(actor.userId) };
  }

  markNotificationsRead(actor: Actor): void {
    this.ctx.notifications.markAllRead(actor.userId);
  }

  // ---------- Timeline (field history + status changes + comments) ----------
  timeline(actor: Actor, entity: string, entityId: string) {
    if (!(ENTITIES as readonly string[]).includes(entity) && entity !== 'leave_application' && entity !== 'attendance_request') {
      throw new DomainError('VALIDATION', 'Unknown entity');
    }
    const audit = this.ctx.audit.forEntity(entity, entityId).map((a) => ({
      kind: a.action === 'status_change' || a.action === 'decision' || a.action === 'submit' || a.action === 'cancel' ? 'status' : 'change',
      at: a.occurredAt,
      user: a.username ?? 'system',
      action: a.action,
      changes: a.changesJson ? (JSON.parse(a.changesJson) as Record<string, { from: unknown; to: unknown }>) : null,
    }));
    const comments = this.ctx.comments.list(entity, entityId).map((c) => ({ kind: 'comment' as const, at: c.createdAt, user: c.username ?? 'system', content: c.content }));
    return [...audit, ...comments].sort((a, b) => (a.at < b.at ? -1 : 1));
  }

  addComment(actor: Actor, entity: string, entityId: string, content: string) {
    const text = content.trim();
    if (!text || text.length > 2000) throw new DomainError('VALIDATION', 'Comment must be 1 to 2000 characters');
    return this.ctx.db.transaction(() => {
      const row = this.ctx.comments.add(entity, entityId, actor.userId, actor.username, text);
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'comment', entity, entityId, after: { comment: text.slice(0, 200) } });
      return row;
    });
  }

  // ---------- Audit ----------
  auditLog(actor: Actor, limit = 200) {
    this.ctx.authorize(actor, 'audit_log', 'read');
    return this.ctx.audit.recent(Math.min(limit, 1000));
  }

  // ---------- Global search (Ctrl+K) ----------
  search(actor: Actor, term: string) {
    const q = term.trim();
    if (q.length < 2) return [];
    const like = `%${q}%`;
    const results: { type: string; label: string; sub: string; route: string }[] = [];
    // Records are searched only for HR roles. Everyone else gets navigation pages only, so search never leaks people.
    const hr = actor.roles.some((r) => r === 'hr_user' || r === 'hr_manager');
    const emps = !hr ? [] : this.ctx.sqlite
      .prepare(
        `SELECT e.id, e.employee_number, e.first_name, e.last_name, e.status FROM employees e
         WHERE e.employee_number LIKE ? OR (e.first_name || ' ' || e.last_name) LIKE ? OR e.work_email LIKE ?
         ORDER BY e.employee_number LIMIT 15`,
      )
      .all(like, like, like) as { id: string; employee_number: string; first_name: string; last_name: string; status: string }[];
    for (const e of emps) results.push({ type: 'Employee', label: `${e.first_name} ${e.last_name}`, sub: `${e.employee_number} · ${e.status}`, route: `/employees/${e.id}` });
    const apps = !hr ? [] : this.ctx.sqlite
      .prepare(
        `SELECT la.id, la.from_date, la.status, e.first_name, e.last_name FROM leave_applications la JOIN employees e ON e.id = la.employee_id
         WHERE la.docstatus != 0 AND (e.first_name || ' ' || e.last_name) LIKE ? ORDER BY la.from_date DESC LIMIT 10`,
      )
      .all(like) as { id: string; from_date: string; status: string; first_name: string; last_name: string }[];
    for (const a of apps) results.push({ type: 'Leave application', label: `${a.first_name} ${a.last_name}`, sub: `${a.from_date} · ${a.status}`, route: `/leaves/applications/${a.id}` });
    const depts = !hr ? [] : this.ctx.masters.departments().filter((d) => d.name.toLowerCase().includes(q.toLowerCase())).slice(0, 5);
    for (const d of depts) results.push({ type: 'Department', label: d.name, sub: d.isGroup ? 'Group' : 'Department', route: `/organization?dept=${d.id}` });
    const pages: [string, string][] = [
      ['Home', '/'],
      ['Employees', '/employees'],
      ['Attendance', '/attendance'],
      ['Leave applications', '/leaves/applications'],
      ['Leave allocations', '/leaves/allocations'],
      ['Leave calendar', '/leaves/calendar'],
      ['Reports', '/reports'],
      ['Settings', '/settings'],
      ['Audit log', '/settings/audit'],
      ['Backup & restore', '/settings/backup'],
    ];
    for (const [label, route] of pages) if (label.toLowerCase().includes(q.toLowerCase())) results.push({ type: 'Page', label, sub: route, route });
    return results.slice(0, 40);
  }

  // ---------- Backup & restore ----------

  /** Writes a consistent snapshot (VACUUM INTO) plus a manifest with SHA-256 and schema version. */
  backup(actor: Actor, destDir: string): { file: string; manifest: BackupManifest } {
    this.ctx.authorize(actor, 'backup', 'create');
    fs.mkdirSync(destDir, { recursive: true });
    const stamp = nowIso().replace(/[:.]/g, '-');
    const file = path.join(destDir, `hrms-backup-${stamp}.sqlite`);
    this.ctx.sqlite.prepare('VACUUM INTO ?').run(file);
    const bytes = fs.readFileSync(file);
    const manifest: BackupManifest = {
      format: 'hrms-backup-v1',
      createdAt: nowIso(),
      schemaVersion: appliedMigrationCount(this.ctx.sqlite),
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      createdBy: actor.username,
    };
    fs.writeFileSync(`${file}.manifest.json`, JSON.stringify(manifest, null, 2));
    this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'backup', entity: 'backup', entityId: path.basename(file), after: { bytes: manifest.bytes, sha256: manifest.sha256 } });
    return { file, manifest };
  }

  /** Verifies checksum, integrity, and that the backup is not from a newer schema. */
  verifyBackup(file: string, currentSchemaVersion: number): { ok: boolean; errors: string[]; manifest: BackupManifest | null } {
    const errors: string[] = [];
    const manifestPath = `${file}.manifest.json`;
    if (!fs.existsSync(file) || !fs.existsSync(manifestPath)) return { ok: false, errors: ['Backup file or manifest is missing'], manifest: null };
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
    const actual = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (actual !== manifest.sha256) errors.push('Checksum mismatch: the backup file was modified or corrupted');
    if (manifest.schemaVersion > currentSchemaVersion) errors.push('Backup was created by a newer version of the app (downgrade not supported)');
    try {
      const db = new Database(file, { readonly: true, fileMustExist: true });
      const res = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
      if (res.integrity_check !== 'ok') errors.push(`Integrity check failed: ${res.integrity_check}`);
      db.close();
    } catch (e) {
      errors.push(`Cannot open backup database: ${(e as Error).message}`);
    }
    return { ok: errors.length === 0, errors, manifest };
  }

  /**
   * Stages a verified backup as the pending restore. The main process swaps it in on next
   * start, before the database is opened, so no open handles are replaced under the app.
   */
  stageRestore(actor: Actor, backupFile: string, userDataDir: string, currentSchemaVersion: number): { pending: string; manifest: BackupManifest } {
    this.ctx.authorize(actor, 'backup', 'write');
    const check = this.verifyBackup(backupFile, currentSchemaVersion);
    if (!check.ok || !check.manifest) throw new DomainError('VALIDATION', `Restore refused: ${check.errors.join('; ')}`);
    this.backup(actor, path.join(userDataDir, 'pre-restore'));
    const pending = path.join(userDataDir, 'pending-restore.sqlite');
    fs.copyFileSync(backupFile, pending);
    return { pending, manifest: check.manifest };
  }
}

export interface BackupManifest {
  format: 'hrms-backup-v1';
  createdAt: string;
  schemaVersion: number;
  sha256: string;
  bytes: number;
  createdBy: string;
}
