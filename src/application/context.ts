/** Shared application context: the acting user, database handles, and authorization. */
import { EventEmitter } from 'node:events';
import { type Db, type OpenedDatabase } from '../infrastructure/db/client';
import { AuditRepo, NotificationRepo, SeriesRepo, SettingsRepo, UserRepo, SessionRepo, CommentRepo } from '../infrastructure/repositories/base';
import { AttendanceRepo, AttendanceRequestRepo } from '../infrastructure/repositories/attendance';
import { EmployeeRepo, MasterRepo, type EmployeeRow } from '../infrastructure/repositories/org';
import { AllocationRepo, ApplicationRepo, BlockListRepo, CompensatoryRepo, LedgerRepo, LeavePeriodRepo, LeavePolicyRepo, LeaveTypeRepo } from '../infrastructure/repositories/leave';
import { DomainError } from '../domain/errors';
import { type Action, type Entity, type Role, decide } from '../domain/permissions';

export interface Actor {
  userId: string;
  username: string;
  roles: Role[];
  employeeId: string | null;
}

/** System actor used by scheduled jobs. Has full rights; never produced from user input. */
export const SYSTEM_ACTOR: Actor = { userId: 'system', username: 'system', roles: ['system_admin', 'hr_manager'], employeeId: null };

export interface AppEvents {
  notification: (n: { userId: string; title: string; message: string; kind: string }) => void;
}

export class AppContext {
  readonly db: Db;
  readonly sqlite: OpenedDatabase['sqlite'];
  readonly audit: AuditRepo;
  readonly series: SeriesRepo;
  readonly settings: SettingsRepo;
  readonly users: UserRepo;
  readonly sessions: SessionRepo;
  readonly notifications: NotificationRepo;
  readonly comments: CommentRepo;
  readonly employees: EmployeeRepo;
  readonly masters: MasterRepo;
  readonly attendance: AttendanceRepo;
  readonly attendanceRequests: AttendanceRequestRepo;
  readonly leaveTypes: LeaveTypeRepo;
  readonly leavePeriods: LeavePeriodRepo;
  readonly leavePolicies: LeavePolicyRepo;
  readonly ledger: LedgerRepo;
  readonly allocations: AllocationRepo;
  readonly applications: ApplicationRepo;
  readonly blockLists: BlockListRepo;
  readonly compensatory: CompensatoryRepo;
  readonly events = new EventEmitter();
  private readonly clock: () => Date;

  constructor(opened: OpenedDatabase, clock: () => Date = () => new Date()) {
    this.db = opened.db;
    this.sqlite = opened.sqlite;
    this.clock = clock;
    this.audit = new AuditRepo(this.db);
    this.series = new SeriesRepo(this.db);
    this.settings = new SettingsRepo(this.db);
    this.users = new UserRepo(this.db);
    this.sessions = new SessionRepo(this.db);
    this.notifications = new NotificationRepo(this.db);
    this.comments = new CommentRepo(this.db);
    this.employees = new EmployeeRepo(this.db);
    this.masters = new MasterRepo(this.db);
    this.attendance = new AttendanceRepo(this.db);
    this.attendanceRequests = new AttendanceRequestRepo(this.db);
    this.leaveTypes = new LeaveTypeRepo(this.db);
    this.leavePeriods = new LeavePeriodRepo(this.db);
    this.leavePolicies = new LeavePolicyRepo(this.db);
    this.ledger = new LedgerRepo(this.db);
    this.allocations = new AllocationRepo(this.db);
    this.applications = new ApplicationRepo(this.db);
    this.blockLists = new BlockListRepo(this.db);
    this.compensatory = new CompensatoryRepo(this.db);
  }

  now(): Date {
    return this.clock();
  }

  /** Today's local calendar date (YYYY-MM-DD) in the configured timezone. */
  today(): string {
    return localDate(this.clock(), this.timezone());
  }

  timezone(): string {
    return this.settings.get<string>('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  }

  /** Throws NOT_PERMITTED unless the actor's roles allow the action on the record relation. */
  authorize(
    actor: Actor,
    entity: Entity,
    action: Action,
    relation: { targetEmployee?: EmployeeRow | null; isApproverOf?: boolean } = {},
  ): void {
    const target = relation.targetEmployee ?? null;
    const actorEmp = actor.employeeId ? this.employees.byId(actor.employeeId) : undefined;
    const isSelf = !!target && actor.employeeId === target.id;
    // A report relation needs a target record. Being an approver only counts for that record.
    const isReport = !!target && ((target.reportsToId === actor.employeeId && actor.employeeId !== null) || relation.isApproverOf === true);
    const isSameDepartment = !!target && !!actorEmp?.departmentId && target.departmentId === actorEmp.departmentId;
    const ok = decide({ role: actor.roles, entity, action, relation: { isSelf, isReport, isSameDepartment } });
    if (!ok) {
      throw new DomainError('NOT_PERMITTED', `Not permitted: ${action} on ${entity}`, { entity, action });
    }
  }

  notify(userIds: string[], n: { title: string; message: string; kind: string; link?: string | null }): void {
    const unique = [...new Set(userIds)];
    this.notifications.add(unique.map((userId) => ({ userId, ...n })));
    for (const userId of unique) this.events.emit('notification', { userId, ...n });
  }
}

/** Formats a Date as YYYY-MM-DD in the given IANA timezone. */
export function localDate(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Minutes since local midnight for a UTC instant in the given timezone. */
export function localMinutes(d: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}
