/** Authentication: local accounts, Argon2id hashes, session tokens, lockout, first-run seeding. */
import { randomBytes, createHash } from 'node:crypto';
import { hashSync, verify } from '@node-rs/argon2';
import { type AppContext, type Actor, SYSTEM_ACTOR } from '../context';
import { DomainError } from '../../domain/errors';
import { type Role } from '../../domain/permissions';
import { LoginInput, ChangePasswordInput, UserInput, SetupInput } from '../../shared/schemas';
import { newId } from '../../infrastructure/repositories/base';

const SESSION_HOURS = 12;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

export const ARGON2_OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 } as const;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export class AuthService {
  constructor(private readonly ctx: AppContext) {}

  /** True until the first administrator has been created. Drives the setup screen. */
  setupRequired(): boolean {
    return this.ctx.users.count() === 0;
  }

  /**
   * First-run setup. Only possible while no account exists, so it cannot be used to
   * take over an installed system. Creates the full-access administrator; no temporary password.
   */
  completeSetup(raw: unknown): { username: string } {
    const input = SetupInput.parse(raw);
    return this.ctx.db.transaction(() => {
      if (this.ctx.users.count() > 0) throw new DomainError('CONFLICT', 'Setup is already complete. Sign in instead.');
      const id = newId();
      this.ctx.users.insert({
        id,
        username: input.username,
        fullName: input.fullName,
        email: input.email ?? null,
        passwordHash: hashSync(input.password, ARGON2_OPTS),
        role: 'system_admin',
        mustChangePassword: false,
      });
      this.ctx.audit.record({ userId: id, username: input.username, action: 'create', entity: 'user', entityId: id, after: { username: input.username, role: 'system_admin', event: 'first_run_setup' } });
      return { username: input.username };
    });
  }

  async login(raw: unknown): Promise<{ token: string; actor: Actor; mustChangePassword: boolean }> {
    const input = LoginInput.parse(raw);
    const user = this.ctx.users.byUsername(input.username);
    const generic = new DomainError('AUTH_FAILED', 'Invalid username or password');
    if (!user || !user.isActive) {
      throw generic;
    }
    if (user.lockedUntil && new Date(user.lockedUntil) > this.ctx.now()) {
      throw new DomainError('AUTH_LOCKED', `Account locked until ${user.lockedUntil}`);
    }
    const ok = await verify(user.passwordHash, input.password);
    if (!ok) {
      const fails = user.failedLogins + 1;
      const lock = fails >= MAX_FAILS ? new Date(this.ctx.now().getTime() + LOCK_MINUTES * 60_000).toISOString() : null;
      this.ctx.users.update(user.id, { failedLogins: lock ? 0 : fails, lockedUntil: lock });
      this.ctx.audit.record({ userId: user.id, username: user.username, action: 'login', entity: 'user', entityId: user.id, after: { result: 'failed' } });
      throw generic;
    }
    this.ctx.users.update(user.id, { failedLogins: 0, lockedUntil: null, lastLoginAt: this.ctx.now().toISOString() });
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(this.ctx.now().getTime() + SESSION_HOURS * 3_600_000).toISOString();
    this.ctx.sessions.purgeExpired(this.ctx.now().toISOString());
    this.ctx.sessions.create(user.id, sha256(token), expires);
    this.ctx.audit.record({ userId: user.id, username: user.username, action: 'login', entity: 'user', entityId: user.id, after: { result: 'ok' } });
    return { token, actor: this.actorOf(user.id), mustChangePassword: user.mustChangePassword };
  }

  /** Resolves a session token to an actor; throws AUTH_FAILED when missing or expired. */
  resolve(token: string): Actor {
    const row = this.ctx.sessions.find(sha256(token));
    if (!row || new Date(row.expiresAt) <= this.ctx.now()) throw new DomainError('AUTH_FAILED', 'Session expired. Please sign in again.');
    return this.actorOf(row.userId);
  }

  logout(token: string): void {
    this.ctx.sessions.delete(sha256(token));
  }

  actorOf(userId: string): Actor {
    const u = this.ctx.users.byId(userId);
    if (!u || !u.isActive) throw new DomainError('AUTH_FAILED', 'User is inactive');
    const emp = this.ctx.employees.byUserId(userId);
    return { userId: u.id, username: u.username, roles: [u.role as Role], employeeId: emp?.id ?? null };
  }

  changePassword(actor: Actor, raw: unknown): void {
    const input = ChangePasswordInput.parse(raw);
    const user = this.ctx.users.byId(actor.userId);
    if (!user) throw new DomainError('NOT_FOUND', 'User not found');
    return this.ctx.db.transaction(() => {
      this.ctx.users.update(user.id, { passwordHash: hashSync(input.newPassword, ARGON2_OPTS), mustChangePassword: false });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'update', entity: 'user', entityId: user.id, after: { event: 'password_changed' } });
    });
  }

  /** Verifies the current password before allowing a change (used by the UI). */
  async verifyCurrent(actor: Actor, password: string): Promise<boolean> {
    const user = this.ctx.users.byId(actor.userId);
    return !!user && verify(user.passwordHash, password);
  }

  listUsers(actor: Actor) {
    this.ctx.authorize(actor, 'user', 'read');
    return this.ctx.users.list();
  }

  createUser(actor: Actor, raw: unknown): string {
    this.ctx.authorize(actor, 'user', 'create');
    const input = UserInput.parse(raw);
    if (this.ctx.users.byUsername(input.username)) throw new DomainError('CONFLICT', `Username "${input.username}" already exists`);
    const id = newId();
    this.ctx.db.transaction(() => {
      this.ctx.users.insert({ id, username: input.username, fullName: input.fullName, email: input.email ?? null, passwordHash: hashSync(input.password, ARGON2_OPTS), role: input.role, mustChangePassword: true });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'create', entity: 'user', entityId: id, after: { username: input.username, role: input.role } });
    });
    return id;
  }

  setActive(actor: Actor, userId: string, active: boolean): void {
    this.ctx.authorize(actor, 'user', 'write');
    if (userId === actor.userId && !active) throw new DomainError('VALIDATION', 'You cannot deactivate your own account');
    this.ctx.db.transaction(() => {
      this.ctx.users.update(userId, { isActive: active });
      this.ctx.audit.record({ userId: actor.userId, username: actor.username, action: 'update', entity: 'user', entityId: userId, after: { isActive: active } });
    });
  }

  get system(): Actor {
    return SYSTEM_ACTOR;
  }
}

