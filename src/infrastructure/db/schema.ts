/**
 * Drizzle schema (SQLite). Dates are stored as local calendar dates ('YYYY-MM-DD' text);
 * instants are stored as UTC ISO strings. Constraints and indexes are declared here and
 * mirrored in the versioned migrations under src/infrastructure/db/migrations.
 */
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const id = () => text('id').primaryKey().$defaultFn(() => randomUUID());
const createdAt = () => text('created_at').notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
const updatedAt = () => text('updated_at').notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);

// ---------- System ----------
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: updatedAt(),
});

export const users = sqliteTable(
  'users',
  {
    id: id(),
    username: text('username').notNull(),
    fullName: text('full_name').notNull(),
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ['employee', 'leave_approver', 'hr_user', 'hr_manager', 'system_admin'] }).notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: text('locked_until'),
    lastLoginAt: text('last_login_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_username_uq').on(t.username)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: id(),
    userId: text('user_id').notNull().references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const numberSeries = sqliteTable('number_series', {
  name: text('name').primaryKey(),
  currentValue: integer('current_value').notNull().default(0),
});

export const notifications = sqliteTable(
  'notifications',
  {
    id: id(),
    userId: text('user_id').notNull().references(() => users.id),
    title: text('title').notNull(),
    message: text('message').notNull(),
    kind: text('kind').notNull(),
    link: text('link'),
    readAt: text('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.readAt)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: id(),
    occurredAt: text('occurred_at').notNull(),
    userId: text('user_id'),
    username: text('username'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    beforeJson: text('before_json'),
    afterJson: text('after_json'),
    changesJson: text('changes_json'),
  },
  (t) => [index('audit_entity_idx').on(t.entity, t.entityId), index('audit_time_idx').on(t.occurredAt)],
);

export const comments = sqliteTable(
  'comments',
  {
    id: id(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    userId: text('user_id'),
    username: text('username'),
    content: text('content').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('comments_entity_idx').on(t.entity, t.entityId)],
);

export const savedFilters = sqliteTable(
  'saved_filters',
  {
    id: id(),
    userId: text('user_id').notNull(),
    entity: text('entity').notNull(),
    name: text('name').notNull(),
    filterJson: text('filter_json').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('saved_filters_uq').on(t.userId, t.entity, t.name)],
);

// ---------- Organization ----------
export const departments = sqliteTable(
  'departments',
  {
    id: id(),
    name: text('name').notNull(),
    parentId: text('parent_id'),
    isGroup: integer('is_group', { mode: 'boolean' }).notNull().default(false),
    leaveBlockListId: text('leave_block_list_id').references(() => leaveBlockLists.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('departments_name_uq').on(t.name),
    foreignKey({ columns: [t.parentId], foreignColumns: [t.id], name: 'departments_parent_fk' }),
    index('departments_parent_idx').on(t.parentId),
  ],
);

export const designations = sqliteTable('designations', {
  id: id(),
  name: text('name').notNull().unique(),
  createdAt: createdAt(),
});

export const branches = sqliteTable('branches', {
  id: id(),
  name: text('name').notNull().unique(),
  createdAt: createdAt(),
});

export const holidayLists = sqliteTable(
  'holiday_lists',
  {
    id: id(),
    name: text('name').notNull(),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    weeklyOffs: text('weekly_offs').notNull().default('[0,6]'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('holiday_lists_name_uq').on(t.name), check('holiday_list_range_ck', sql`${t.fromDate} <= ${t.toDate}`)],
);

export const holidays = sqliteTable(
  'holidays',
  {
    id: id(),
    holidayListId: text('holiday_list_id').notNull().references(() => holidayLists.id, { onDelete: 'cascade' }),
    holidayDate: text('holiday_date').notNull(),
    description: text('description').notNull(),
    isWeeklyOff: integer('is_weekly_off', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('holidays_list_date_uq').on(t.holidayListId, t.holidayDate)],
);

export const employees = sqliteTable(
  'employees',
  {
    id: id(),
    employeeNumber: text('employee_number').notNull(),
    firstName: text('first_name').notNull(),
    middleName: text('middle_name'),
    lastName: text('last_name').notNull(),
    gender: text('gender'),
    dateOfBirth: text('date_of_birth'),
    dateOfJoining: text('date_of_joining').notNull(),
    status: text('status', { enum: ['active', 'inactive', 'suspended', 'left'] }).notNull().default('active'),
    relievingDate: text('relieving_date'),
    departmentId: text('department_id').references(() => departments.id),
    designationId: text('designation_id').references(() => designations.id),
    branchId: text('branch_id').references(() => branches.id),
    employmentType: text('employment_type', { enum: ['full_time', 'part_time', 'contract', 'intern'] }).notNull().default('full_time'),
    reportsToId: text('reports_to_id'),
    userId: text('user_id').references(() => users.id),
    leaveApproverUserId: text('leave_approver_user_id').references(() => users.id),
    holidayListId: text('holiday_list_id').references(() => holidayLists.id),
    defaultLeavePolicyId: text('default_leave_policy_id').references(() => leavePolicies.id),
    workEmail: text('work_email'),
    phone: text('phone'),
    emergencyContactName: text('emergency_contact_name'),
    emergencyContactPhone: text('emergency_contact_phone'),
    address: text('address'),
    attendanceDeviceId: text('attendance_device_id'),
    photoPath: text('photo_path'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('employees_number_uq').on(t.employeeNumber),
    uniqueIndex('employees_device_uq').on(t.attendanceDeviceId),
    index('employees_status_idx').on(t.status),
    index('employees_department_idx').on(t.departmentId),
    index('employees_reports_to_idx').on(t.reportsToId),
    foreignKey({ columns: [t.reportsToId], foreignColumns: [t.id], name: 'employees_reports_to_fk' }),
    check('employees_status_relieving_ck', sql`${t.status} != 'left' OR ${t.relievingDate} IS NOT NULL`),
  ],
);

// ---------- Attendance ----------
export const employeeCheckins = sqliteTable(
  'employee_checkins',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    timestampUtc: text('timestamp_utc').notNull(),
    attendanceDate: text('attendance_date').notNull(),
    logType: text('log_type', { enum: ['IN', 'OUT'] }).notNull(),
    source: text('source', { enum: ['manual', 'kiosk', 'import'] }).notNull().default('manual'),
    notes: text('notes'),
    createdAt: createdAt(),
  },
  (t) => [index('checkins_emp_date_idx').on(t.employeeId, t.attendanceDate)],
);

export const attendance = sqliteTable(
  'attendance',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    attendanceDate: text('attendance_date').notNull(),
    status: text('status', { enum: ['present', 'absent', 'on_leave', 'half_day', 'work_from_home'] }).notNull(),
    leaveTypeId: text('leave_type_id').references(() => leaveTypes.id),
    leaveApplicationId: text('leave_application_id'),
    workingHours: real('working_hours').notNull().default(0),
    lateEntry: integer('late_entry', { mode: 'boolean' }).notNull().default(false),
    earlyExit: integer('early_exit', { mode: 'boolean' }).notNull().default(false),
    absenceReason: text('absence_reason'),
    source: text('source', { enum: ['manual', 'auto_checkin', 'auto_absent', 'leave', 'request', 'import'] }).notNull().default('manual'),
    /** 0 = draft/active, 1 = submitted, 2 = cancelled. Only non-cancelled rows count. */
    docstatus: integer('docstatus').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // One active attendance per employee per date (cancelled rows are kept as history).
    uniqueIndex('attendance_active_uq').on(t.employeeId, t.attendanceDate).where(sql`${t.docstatus} != 2`),
    index('attendance_date_idx').on(t.attendanceDate),
    index('attendance_leave_app_idx').on(t.leaveApplicationId),
    check('attendance_docstatus_ck', sql`${t.docstatus} IN (0,1,2)`),
  ],
);

export const attendanceRequests = sqliteTable(
  'attendance_requests',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    reason: text('reason', { enum: ['on_duty', 'work_from_home', 'missed_punch'] }).notNull(),
    explanation: text('explanation').notNull(),
    status: text('status', { enum: ['open', 'approved', 'rejected', 'cancelled'] }).notNull().default('open'),
    approverUserId: text('approver_user_id'),
    decisionNote: text('decision_note'),
    decidedAt: text('decided_at'),
    docstatus: integer('docstatus').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('att_req_emp_idx').on(t.employeeId), check('att_req_range_ck', sql`${t.fromDate} <= ${t.toDate}`)],
);

// ---------- Leave ----------
export const leaveTypes = sqliteTable(
  'leave_types',
  {
    id: id(),
    name: text('name').notNull(),
    maxLeavesAllowed: real('max_leaves_allowed'),
    maxContinuousDays: integer('max_continuous_days'),
    isCarryForward: integer('is_carry_forward', { mode: 'boolean' }).notNull().default(false),
    carryForwardExpiryDays: integer('carry_forward_expiry_days'),
    maxCarryForward: real('max_carry_forward'),
    isLeaveWithoutPay: integer('is_leave_without_pay', { mode: 'boolean' }).notNull().default(false),
    allowNegativeBalance: integer('allow_negative_balance', { mode: 'boolean' }).notNull().default(false),
    includeHolidays: integer('include_holidays', { mode: 'boolean' }).notNull().default(false),
    isHalfDayAllowed: integer('is_half_day_allowed', { mode: 'boolean' }).notNull().default(true),
    applicableAfterDays: integer('applicable_after_days').notNull().default(0),
    allowOverApplication: integer('allow_over_application', { mode: 'boolean' }).notNull().default(false),
    isCompensatory: integer('is_compensatory', { mode: 'boolean' }).notNull().default(false),
    color: text('color').notNull().default('#2563eb'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('leave_types_name_uq').on(t.name),
    check('leave_type_nonneg_ck', sql`${t.applicableAfterDays} >= 0`),
  ],
);

export const leavePeriods = sqliteTable(
  'leave_periods',
  {
    id: id(),
    name: text('name').notNull(),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [check('leave_period_range_ck', sql`${t.fromDate} <= ${t.toDate}`), uniqueIndex('leave_periods_name_uq').on(t.name)],
);

export const leavePolicies = sqliteTable('leave_policies', {
  id: id(),
  name: text('name').notNull().unique(),
  createdAt: createdAt(),
});

export const leavePolicyDetails = sqliteTable(
  'leave_policy_details',
  {
    id: id(),
    policyId: text('policy_id').notNull().references(() => leavePolicies.id, { onDelete: 'cascade' }),
    leaveTypeId: text('leave_type_id').notNull().references(() => leaveTypes.id),
    annualAllocation: real('annual_allocation').notNull(),
  },
  (t) => [
    uniqueIndex('policy_detail_uq').on(t.policyId, t.leaveTypeId),
    check('policy_detail_nonneg_ck', sql`${t.annualAllocation} >= 0`),
  ],
);

export const leaveAllocations = sqliteTable(
  'leave_allocations',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    leaveTypeId: text('leave_type_id').notNull().references(() => leaveTypes.id),
    leavePeriodId: text('leave_period_id').references(() => leavePeriods.id),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    newLeaves: real('new_leaves').notNull(),
    carryForwardedLeaves: real('carry_forwarded_leaves').notNull().default(0),
    totalLeaves: real('total_leaves').notNull(),
    docstatus: integer('docstatus').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    index('alloc_emp_type_idx').on(t.employeeId, t.leaveTypeId),
    check('alloc_range_ck', sql`${t.fromDate} <= ${t.toDate}`),
    check('alloc_total_ck', sql`${t.totalLeaves} = ${t.newLeaves} + ${t.carryForwardedLeaves}`),
  ],
);

export const leaveApplications = sqliteTable(
  'leave_applications',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    leaveTypeId: text('leave_type_id').notNull().references(() => leaveTypes.id),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    halfDay: integer('half_day', { mode: 'boolean' }).notNull().default(false),
    halfDayDate: text('half_day_date'),
    totalLeaveDays: real('total_leave_days').notNull(),
    reason: text('reason').notNull().default(''),
    leaveApproverUserId: text('leave_approver_user_id').references(() => users.id),
    status: text('status', { enum: ['open', 'approved', 'rejected', 'cancelled'] }).notNull().default('open'),
    postingDate: text('posting_date').notNull(),
    balanceBefore: real('balance_before').notNull().default(0),
    decisionNote: text('decision_note'),
    decidedAt: text('decided_at'),
    /** 0 = draft, 1 = submitted (open/approved/rejected), 2 = cancelled. */
    docstatus: integer('docstatus').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('leave_app_emp_idx').on(t.employeeId, t.status),
    index('leave_app_status_idx').on(t.status),
    check('leave_app_range_ck', sql`${t.fromDate} <= ${t.toDate}`),
    check('leave_app_days_ck', sql`${t.totalLeaveDays} > 0`),
    check('leave_app_half_ck', sql`${t.halfDay} = 0 OR ${t.halfDayDate} IS NOT NULL`),
  ],
);

/** Immutable by database trigger (see migration 0001): no UPDATE or DELETE allowed. */
export const leaveLedgerEntries = sqliteTable(
  'leave_ledger_entries',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    leaveTypeId: text('leave_type_id').notNull().references(() => leaveTypes.id),
    transactionType: text('transaction_type', {
      enum: ['allocation', 'application', 'carry_forward', 'expiry', 'reversal', 'compensatory'],
    }).notNull(),
    leaves: real('leaves').notNull(),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date'),
    expiresOn: text('expires_on'),
    referenceType: text('reference_type').notNull(),
    referenceId: text('reference_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('ledger_emp_type_idx').on(t.employeeId, t.leaveTypeId),
    index('ledger_ref_idx').on(t.referenceType, t.referenceId),
    check('ledger_nonzero_ck', sql`${t.leaves} != 0`),
  ],
);

export const leaveBlockLists = sqliteTable(
  'leave_block_lists',
  {
    id: id(),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('leave_block_lists_name_uq').on(t.name)],
);

export const leaveBlockDates = sqliteTable(
  'leave_block_dates',
  {
    id: id(),
    blockListId: text('block_list_id').notNull().references(() => leaveBlockLists.id, { onDelete: 'cascade' }),
    fromDate: text('from_date').notNull(),
    toDate: text('to_date').notNull(),
    reason: text('reason').notNull().default(''),
  },
  (t) => [check('block_range_ck', sql`${t.fromDate} <= ${t.toDate}`)],
);

export const leaveBlockAllowedUsers = sqliteTable(
  'leave_block_allowed_users',
  {
    blockListId: text('block_list_id').notNull().references(() => leaveBlockLists.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.blockListId, t.userId] })],
);

export const compensatoryRequests = sqliteTable(
  'compensatory_requests',
  {
    id: id(),
    employeeId: text('employee_id').notNull().references(() => employees.id),
    workedOnDate: text('worked_on_date').notNull(),
    leaveDays: real('leave_days').notNull().default(1),
    reason: text('reason').notNull(),
    leaveApproverUserId: text('leave_approver_user_id').references(() => users.id),
    status: text('status', { enum: ['open', 'approved', 'rejected', 'cancelled'] }).notNull().default('open'),
    allocationId: text('allocation_id'),
    decidedAt: text('decided_at'),
    docstatus: integer('docstatus').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [check('comp_days_ck', sql`${t.leaveDays} > 0`)],
);
