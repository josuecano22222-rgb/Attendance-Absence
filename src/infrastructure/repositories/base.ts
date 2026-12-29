/** Cross-cutting repositories: audit trail, number series, settings, users, sessions, notifications, comments. */
import { desc, eq, and, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { type Db } from '../db/client';
import * as s from '../db/schema';

export const nowIso = () => new Date().toISOString();

export function newId(): string {
  return randomUUID();
}

export interface AuditRecord {
  userId: string | null;
  username: string | null;
  action: 'create' | 'update' | 'submit' | 'cancel' | 'delete' | 'status_change' | 'login' | 'logout' | 'restore' | 'backup' | 'import' | 'export' | 'comment' | 'allocation' | 'decision';
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

/** Field-level diff of two plain objects. Only keys that changed are returned. */
export function diffFields(before: Record<string, unknown> | null | undefined, after: Record<string, unknown> | null | undefined): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const k of keys) {
    const a = before?.[k];
    const b = after?.[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { from: a ?? null, to: b ?? null };
  }
  return out;
}

export class AuditRepo {
  constructor(private readonly db: Db) {}

  record(r: AuditRecord): void {
    const changes = r.before !== undefined || r.after !== undefined
      ? diffFields(r.before as Record<string, unknown>, r.after as Record<string, unknown>)
      : undefined;
    this.db
      .insert(s.auditLog)
      .values({
        id: newId(),
        occurredAt: nowIso(),
        userId: r.userId,
        username: r.username,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        beforeJson: r.before === undefined ? null : JSON.stringify(r.before),
        afterJson: r.after === undefined ? null : JSON.stringify(r.after),
        changesJson: changes ? JSON.stringify(changes) : null,
      })
      .run();
  }

  forEntity(entity: string, entityId: string) {
    return this.db
      .select()
      .from(s.auditLog)
      .where(and(eq(s.auditLog.entity, entity), eq(s.auditLog.entityId, entityId)))
      .orderBy(desc(s.auditLog.occurredAt))
      .all();
  }

  recent(limit: number) {
    return this.db.select().from(s.auditLog).orderBy(desc(s.auditLog.occurredAt)).limit(limit).all();
  }
}

export class SeriesRepo {
  constructor(private readonly db: Db) {}

  /** Atomically increments and returns the next number of a named series. Call inside a transaction. */
  next(name: string): number {
    this.db
      .insert(s.numberSeries)
      .values({ name, currentValue: 0 })
      .onConflictDoNothing()
      .run();
    this.db
      .update(s.numberSeries)
      .set({ currentValue: sql`${s.numberSeries.currentValue} + 1` })
      .where(eq(s.numberSeries.name, name))
      .run();
    const row = this.db.select().from(s.numberSeries).where(eq(s.numberSeries.name, name)).get();
    if (!row) throw new Error(`Series ${name} missing`);
    return row.currentValue;
  }
}

export class SettingsRepo {
  constructor(private readonly db: Db) {}

  get<T>(key: string, fallback: T): T {
    const row = this.db.select().from(s.settings).where(eq(s.settings.key, key)).get();
    return row ? (JSON.parse(row.valueJson) as T) : fallback;
  }

  set(key: string, value: unknown): void {
    const json = JSON.stringify(value);
    this.db
      .insert(s.settings)
      .values({ key, valueJson: json })
      .onConflictDoUpdate({ target: s.settings.key, set: { valueJson: json, updatedAt: nowIso() } })
      .run();
  }
}

export interface UserRow {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  passwordHash: string;
  role: string;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLogins: number;
  lockedUntil: string | null;
}

export class UserRepo {
  constructor(private readonly db: Db) {}

  count(): number {
    return this.db.select({ n: sql<number>`count(*)` }).from(s.users).get()?.n ?? 0;
  }

  byUsername(username: string): UserRow | undefined {
    return this.db.select().from(s.users).where(eq(s.users.username, username)).get() as UserRow | undefined;
  }

  byId(id: string): UserRow | undefined {
    return this.db.select().from(s.users).where(eq(s.users.id, id)).get() as UserRow | undefined;
  }

  list() {
    return this.db
      .select({
        id: s.users.id,
        username: s.users.username,
        fullName: s.users.fullName,
        email: s.users.email,
        role: s.users.role,
        isActive: s.users.isActive,
        lastLoginAt: s.users.lastLoginAt,
      })
      .from(s.users)
      .orderBy(s.users.username)
      .all();
  }

  usersWithRoles(roles: string[]): { id: string }[] {
    return this.db
      .select({ id: s.users.id })
      .from(s.users)
      .where(and(eq(s.users.isActive, true), sql`${s.users.role} IN (${sql.join(roles.map((r) => sql`${r}`), sql`, `)})`))
      .all();
  }

  insert(row: Omit<UserRow, 'failedLogins' | 'lockedUntil' | 'mustChangePassword' | 'isActive'> & Partial<Pick<UserRow, 'isActive' | 'mustChangePassword'>>): void {
    this.db
      .insert(s.users)
      .values({
        id: row.id,
        username: row.username,
        fullName: row.fullName,
        email: row.email,
        passwordHash: row.passwordHash,
        role: row.role as typeof s.users.$inferInsert['role'],
        isActive: row.isActive ?? true,
        mustChangePassword: row.mustChangePassword ?? false,
      })
      .run();
  }

  update(id: string, patch: Partial<typeof s.users.$inferInsert>): void {
    this.db.update(s.users).set({ ...patch, updatedAt: nowIso() }).where(eq(s.users.id, id)).run();
  }
}

export class SessionRepo {
  constructor(private readonly db: Db) {}

  create(userId: string, tokenHash: string, expiresAt: string): void {
    this.db.insert(s.sessions).values({ id: newId(), userId, tokenHash, expiresAt }).run();
  }

  find(tokenHash: string) {
    return this.db.select().from(s.sessions).where(eq(s.sessions.tokenHash, tokenHash)).get();
  }

  delete(tokenHash: string): void {
    this.db.delete(s.sessions).where(eq(s.sessions.tokenHash, tokenHash)).run();
  }

  purgeExpired(now: string): void {
    this.db.delete(s.sessions).where(sql`${s.sessions.expiresAt} < ${now}`).run();
  }
}

export class NotificationRepo {
  constructor(private readonly db: Db) {}

  add(rows: { userId: string; title: string; message: string; kind: string; link?: string | null }[]): void {
    if (rows.length === 0) return;
    this.db
      .insert(s.notifications)
      .values(rows.map((r) => ({ id: newId(), userId: r.userId, title: r.title, message: r.message, kind: r.kind, link: r.link ?? null })))
      .run();
  }

  forUser(userId: string, limit = 50) {
    return this.db
      .select()
      .from(s.notifications)
      .where(eq(s.notifications.userId, userId))
      .orderBy(desc(s.notifications.createdAt))
      .limit(limit)
      .all();
  }

  unreadCount(userId: string): number {
    return this.db
      .select({ n: sql<number>`count(*)` })
      .from(s.notifications)
      .where(and(eq(s.notifications.userId, userId), isNull(s.notifications.readAt)))
      .get()?.n ?? 0;
  }

  markAllRead(userId: string): void {
    this.db
      .update(s.notifications)
      .set({ readAt: nowIso() })
      .where(and(eq(s.notifications.userId, userId), isNull(s.notifications.readAt)))
      .run();
  }
}

export class CommentRepo {
  constructor(private readonly db: Db) {}

  add(entity: string, entityId: string, userId: string | null, username: string | null, content: string) {
    const row = { id: newId(), entity, entityId, userId, username, content };
    this.db.insert(s.comments).values(row).run();
    return row;
  }

  list(entity: string, entityId: string) {
    return this.db
      .select()
      .from(s.comments)
      .where(and(eq(s.comments.entity, entity), eq(s.comments.entityId, entityId)))
      .orderBy(s.comments.createdAt)
      .all();
  }
}
