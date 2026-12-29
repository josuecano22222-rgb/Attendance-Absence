/**
 * Permission model: role × entity × action, with a scope (self | reports | department | all).
 * Pure data + a single decision function. Enforced in the application layer, never in the UI.
 */
export const ROLES = ['employee', 'leave_approver', 'hr_user', 'hr_manager', 'system_admin'] as const;
export type Role = (typeof ROLES)[number];

export const ENTITIES = [
  'employee',
  'department',
  'designation',
  'branch',
  'holiday_list',
  'checkin',
  'attendance',
  'attendance_request',
  'leave_type',
  'leave_period',
  'leave_policy',
  'leave_allocation',
  'leave_application',
  'leave_ledger',
  'leave_block_list',
  'compensatory_request',
  'report',
  'settings',
  'user',
  'backup',
  'audit_log',
  'notification',
] as const;
export type Entity = (typeof ENTITIES)[number];

export const ACTIONS = ['read', 'create', 'write', 'submit', 'cancel', 'delete', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export type Scope = 'self' | 'reports' | 'department' | 'all';

const SCOPE_RANK: Record<Scope, number> = { self: 1, reports: 2, department: 3, all: 4 };

type Grants = Partial<Record<Entity, Partial<Record<Action, Scope>>>>;

const ALL_ACTIONS: Partial<Record<Action, Scope>> = Object.fromEntries(
  ACTIONS.map((a) => [a, 'all' as Scope]),
) as Partial<Record<Action, Scope>>;

export const ROLE_GRANTS: Record<Role, Grants> = {
  employee: {
    employee: { read: 'self', write: 'self' },
    checkin: { create: 'self', read: 'self' },
    attendance: { read: 'self' },
    attendance_request: { create: 'self', read: 'self' },
    leave_application: { create: 'self', read: 'self', submit: 'self', cancel: 'self' },
    compensatory_request: { create: 'self', read: 'self' },
    leave_ledger: { read: 'self' },
    leave_allocation: { read: 'self' },
    notification: { read: 'self' },
  },
  leave_approver: {
    employee: { read: 'reports' },
    attendance: { read: 'reports' },
    attendance_request: { create: 'self', read: 'reports', write: 'reports', submit: 'reports' },
    leave_application: { create: 'self', read: 'reports', submit: 'reports', write: 'reports', cancel: 'self' },
    leave_ledger: { read: 'reports' },
    leave_allocation: { read: 'reports' },
    report: { read: 'reports', export: 'reports' },
    notification: { read: 'self' },
    checkin: { create: 'self', read: 'self' },
    compensatory_request: { create: 'self', read: 'self', submit: 'reports' },
  },
  hr_user: {
    employee: { read: 'all', create: 'all', write: 'all' },
    department: { read: 'all' },
    designation: { read: 'all' },
    branch: { read: 'all' },
    holiday_list: { read: 'all' },
    checkin: { read: 'all', create: 'all', write: 'all' },
    attendance: { read: 'all', create: 'all', write: 'all' },
    attendance_request: { read: 'all', create: 'all', write: 'all', submit: 'all' },
    leave_type: { read: 'all' },
    leave_period: { read: 'all' },
    leave_policy: { read: 'all' },
    leave_allocation: { read: 'all', create: 'all', write: 'all', submit: 'all' },
    leave_application: { read: 'all', create: 'all', write: 'all', submit: 'all' },
    leave_ledger: { read: 'all' },
    leave_block_list: { read: 'all' },
    compensatory_request: { read: 'all', create: 'all', submit: 'all' },
    report: { read: 'all', export: 'all' },
    notification: { read: 'self' },
  },
  hr_manager: {
    employee: ALL_ACTIONS,
    department: ALL_ACTIONS,
    designation: ALL_ACTIONS,
    branch: ALL_ACTIONS,
    holiday_list: ALL_ACTIONS,
    checkin: ALL_ACTIONS,
    attendance: ALL_ACTIONS,
    attendance_request: ALL_ACTIONS,
    leave_type: ALL_ACTIONS,
    leave_period: ALL_ACTIONS,
    leave_policy: ALL_ACTIONS,
    leave_allocation: ALL_ACTIONS,
    leave_application: ALL_ACTIONS,
    leave_ledger: { read: 'all' },
    leave_block_list: ALL_ACTIONS,
    compensatory_request: ALL_ACTIONS,
    report: ALL_ACTIONS,
    settings: { read: 'all', write: 'all' },
    notification: { read: 'self' },
    audit_log: { read: 'all', export: 'all' },
  },
  /** Full access: the account created during first-run setup. Every action on every entity, widest scope. */
  system_admin: Object.fromEntries(ENTITIES.map((e) => [e, ALL_ACTIONS])) as Grants,
};

export interface PermissionQuery {
  role: Role | Role[];
  entity: Entity;
  action: Action;
  /** Relationship of the acting user to the target record. */
  relation: { isSelf: boolean; isReport: boolean; isSameDepartment: boolean };
}

/**
 * Returns the widest scope granted across all of the user's roles, or null when denied.
 * A scope is satisfied when the record relation is within it ('all' covers everything).
 */
export function decide(q: PermissionQuery): boolean {
  const roles = Array.isArray(q.role) ? q.role : [q.role];
  let granted: Scope | null = null;
  for (const r of roles) {
    const scope = ROLE_GRANTS[r][q.entity]?.[q.action];
    if (scope && (granted === null || SCOPE_RANK[scope] > SCOPE_RANK[granted])) granted = scope;
  }
  if (granted === null) return false;
  switch (granted) {
    case 'all':
      return true;
    case 'department':
      return q.relation.isSameDepartment || q.relation.isReport || q.relation.isSelf;
    case 'reports':
      return q.relation.isReport || q.relation.isSelf;
    case 'self':
      return q.relation.isSelf;
  }
}
