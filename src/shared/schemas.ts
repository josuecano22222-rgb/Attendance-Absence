/** Zod schemas shared by renderer forms, IPC validation, and services. */
import { z } from 'zod';
import { isIsoDate } from '../domain/dates';
import { EMPLOYEE_STATUSES } from '../domain/employee';
import { ROLES } from '../domain/permissions';

export const IsoDateSchema = z
  .string()
  .refine(isIsoDate, { message: 'Must be a valid date (YYYY-MM-DD)' });

export const IdSchema = z.string().min(1).max(64);
export const NameSchema = z.string().trim().min(1, 'Required').max(120);
export const OptionalText = z.string().trim().max(2000).optional().nullable();
export const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:MM');

const refineRange = <T extends { from: string; to: string }>(schema: z.ZodType<T>) =>
  schema.refine((v) => v.from <= v.to, { message: 'From date must be on or before to date', path: ['to'] });

export const EmployeeInput = z.object({
  firstName: NameSchema,
  middleName: z.string().trim().max(120).optional().nullable(),
  lastName: NameSchema,
  gender: z.string().trim().min(1).max(64).optional().nullable(),
  dateOfBirth: IsoDateSchema.optional().nullable(),
  dateOfJoining: IsoDateSchema,
  status: z.enum(EMPLOYEE_STATUSES).default('active'),
  relievingDate: IsoDateSchema.optional().nullable(),
  departmentId: IdSchema.optional().nullable(),
  designationId: IdSchema.optional().nullable(),
  branchId: IdSchema.optional().nullable(),
  employmentType: z.string().trim().min(1).max(64).default('full_time'),
  reportsToId: IdSchema.optional().nullable(),
  userId: IdSchema.optional().nullable(),
  leaveApproverUserId: IdSchema.optional().nullable(),
  holidayListId: IdSchema.optional().nullable(),
  defaultLeavePolicyId: IdSchema.optional().nullable(),
  workEmail: z.string().email().optional().nullable().or(z.literal('')),
  phone: z.string().max(40).optional().nullable(),
  emergencyContactName: z.string().max(120).optional().nullable(),
  emergencyContactPhone: z.string().max(40).optional().nullable(),
  address: OptionalText,
  attendanceDeviceId: z.string().max(64).optional().nullable(),
});
export type EmployeeInput = z.infer<typeof EmployeeInput>;

export const EmployeeUpdate = EmployeeInput.partial();
export type EmployeeUpdate = z.infer<typeof EmployeeUpdate>;

export const DepartmentInput = z.object({
  name: NameSchema,
  parentId: IdSchema.optional().nullable(),
  isGroup: z.boolean().default(false),
  leaveBlockListId: IdSchema.optional().nullable(),
});

export const NamedMasterInput = z.object({ name: NameSchema });

export const HolidayListInput = refineRange(
  z.object({
    name: NameSchema,
    from: IsoDateSchema,
    to: IsoDateSchema,
    weeklyOffs: z.array(z.number().int().min(0).max(6)).max(7).default([0, 6]),
  }),
);

export const HolidayInput = z.object({
  holidayListId: IdSchema,
  date: IsoDateSchema,
  description: NameSchema,
});

export const CheckinInput = z.object({
  employeeId: IdSchema,
  timestampUtc: z.string().datetime(),
  logType: z.enum(['IN', 'OUT']),
  source: z.enum(['manual', 'kiosk', 'import']).default('manual'),
  notes: z.string().max(500).optional().nullable(),
});

export const AttendanceInput = z.object({
  employeeId: IdSchema,
  date: IsoDateSchema,
  status: z.enum(['present', 'absent', 'on_leave', 'half_day', 'work_from_home']),
  workingHours: z.number().min(0).max(24).default(0),
  absenceReason: z.string().max(300).optional().nullable(),
});

export const BulkAttendanceInput = z.object({
  employeeIds: z.array(IdSchema).min(1).max(5000),
  date: IsoDateSchema,
  status: z.enum(['present', 'absent', 'work_from_home']),
  absenceReason: z.string().max(300).optional().nullable(),
});

export const AttendanceRequestInput = refineRange(
  z.object({
    employeeId: IdSchema,
    from: IsoDateSchema,
    to: IsoDateSchema,
    reason: z.enum(['on_duty', 'work_from_home', 'missed_punch']),
    explanation: z.string().trim().min(3).max(1000),
  }),
);

export const LeaveTypeInput = z.object({
  name: NameSchema,
  maxLeavesAllowed: z.number().nonnegative().optional().nullable(),
  maxContinuousDays: z.number().int().positive().optional().nullable(),
  isCarryForward: z.boolean().default(false),
  carryForwardExpiryDays: z.number().int().positive().optional().nullable(),
  maxCarryForward: z.number().nonnegative().optional().nullable(),
  isLeaveWithoutPay: z.boolean().default(false),
  allowNegativeBalance: z.boolean().default(false),
  includeHolidays: z.boolean().default(false),
  isHalfDayAllowed: z.boolean().default(true),
  applicableAfterDays: z.number().int().nonnegative().default(0),
  allowOverApplication: z.boolean().default(false),
  isCompensatory: z.boolean().default(false),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563eb'),
});

export const LeavePeriodInput = refineRange(
  z.object({ name: NameSchema, from: IsoDateSchema, to: IsoDateSchema, isActive: z.boolean().default(true) }),
);

export const LeavePolicyInput = z.object({
  name: NameSchema,
  details: z
    .array(z.object({ leaveTypeId: IdSchema, annualAllocation: z.number().nonnegative() }))
    .max(50),
});

export const AllocationInput = refineRange(
  z.object({
    employeeId: IdSchema,
    leaveTypeId: IdSchema,
    from: IsoDateSchema,
    to: IsoDateSchema,
    newLeaves: z.number().positive().max(366),
    carryForward: z.boolean().default(false),
    prorate: z.boolean().default(false),
  }),
);

export const BulkAllocationInput = refineRange(
  z.object({
    scope: z.enum(['all', 'department', 'policy']),
    scopeId: IdSchema.optional().nullable(),
    leaveTypeId: IdSchema.optional().nullable(),
    from: IsoDateSchema,
    to: IsoDateSchema,
    newLeaves: z.number().positive().max(366).optional().nullable(),
    prorate: z.boolean().default(true),
    carryForward: z.boolean().default(false),
  }),
);

export const LeaveApplicationInput = refineRange(
  z.object({
    employeeId: IdSchema,
    leaveTypeId: IdSchema,
    from: IsoDateSchema,
    to: IsoDateSchema,
    halfDay: z.boolean().default(false),
    halfDayDate: IsoDateSchema.optional().nullable(),
    reason: z.string().max(1000).default(''),
  }),
);

export const LeaveDecisionInput = z.object({
  id: IdSchema,
  decision: z.enum(['approve', 'reject']),
  note: z.string().max(500).optional().nullable(),
});

export const LeaveBlockListInput = z.object({
  name: NameSchema,
  dates: z.array(z.object({ from: IsoDateSchema, to: IsoDateSchema, reason: z.string().max(200).default('') })).max(500),
  allowedUserIds: z.array(IdSchema).max(500).default([]),
});

export const CompensatoryInput = z.object({
  employeeId: IdSchema,
  workedOnDate: IsoDateSchema,
  leaveDays: z.number().positive().max(1).default(1),
  reason: z.string().trim().min(3).max(500),
});

export const UserInput = z.object({
  username: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  fullName: NameSchema,
  email: z.string().email().optional().nullable(),
  role: z.enum(ROLES),
  password: z.string().min(12, 'At least 12 characters').max(256),
});

/** First-run administrator. Password policy: 12+ characters, not the username, and a mix of letters and digits. */
export const SetupInput = z
  .object({
    fullName: NameSchema,
    username: z.string().trim().min(3, 'At least 3 characters').max(64).regex(/^[a-zA-Z0-9._-]+$/, 'Letters, digits, dot, dash and underscore only'),
    email: z.string().trim().email().optional().nullable().or(z.literal('').transform(() => null)),
    password: z.string().min(12, 'At least 12 characters').max(256),
    confirmPassword: z.string().max(256),
  })
  .refine((v) => v.password === v.confirmPassword, { message: 'The passwords do not match', path: ['confirmPassword'] })
  .refine((v) => v.password.toLowerCase() !== v.username.toLowerCase(), { message: 'The password must not be the username', path: ['password'] })
  .refine((v) => /[a-zA-Z]/.test(v.password) && /[0-9]/.test(v.password), { message: 'Use at least one letter and one digit', path: ['password'] });

export const LoginInput = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});

export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(12, 'At least 12 characters').max(256),
});

export const ListQuery = z.object({
  entity: z.string().min(1).max(64),
  search: z.string().max(200).optional(),
  filters: z
    .array(
      z.object({
        field: z.string().min(1).max(64),
        op: z.enum(['=', '!=', '>', '>=', '<', '<=', 'like', 'in', 'between', 'is_set']),
        value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]).optional(),
      }),
    )
    .max(30)
    .default([]),
  sortBy: z.string().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
  page: z.number().int().min(1).default(1),
  pageSize: z.union([z.literal(20), z.literal(100), z.literal(500)]).default(20),
});
export type ListQuery = z.infer<typeof ListQuery>;

export const ReportQuery = z.object({
  report: z.enum([
    'monthly_attendance',
    'daily_attendance',
    'absence_summary',
    'late_early',
    'leave_balance',
    'leave_balance_summary',
    'leave_ledger',
    'leave_applications',
    'leave_calendar',
    'headcount',
    'employee_directory',
  ]),
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  departmentId: IdSchema.optional().nullable(),
  leaveTypeId: IdSchema.optional().nullable(),
  status: z.string().max(20).optional().nullable(),
});
export type ReportQuery = z.infer<typeof ReportQuery>;

export const ExportRequest = z.object({
  report: ReportQuery,
  format: z.enum(['csv', 'xlsx', 'pdf']),
  columns: z.array(z.string().min(1).max(64)).max(60).optional(),
  title: z.string().max(120).optional(),
  locale: z.enum(['en', 'ar']).default('en'),
  landscape: z.boolean().default(false),
  includeSummary: z.boolean().default(true),
  sheetName: z.string().max(31).optional(),
  paperSize: z.enum(['A4', 'Letter']).default('A4'),
  rtl: z.boolean().optional(),
});
export type ExportRequest = z.infer<typeof ExportRequest>;

/** Query for the unified table workspace (same filter grammar as the list engine). */
export const TableQuery = z.object({
  table: z.string().min(1).max(64),
  search: z.string().max(200).optional(),
  filters: ListQuery.shape.filters,
  sortBy: z.string().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
  page: z.number().int().min(1).default(1),
  pageSize: z.union([z.literal(20), z.literal(100), z.literal(500)]).default(20),
  groupBy: z.string().max(64).optional(),
  columns: z.array(z.string().max(64)).max(60).optional(),
  all: z.boolean().optional(),
});
export type TableQuery = z.infer<typeof TableQuery>;

export const TableExportRequest = z.object({
  query: TableQuery,
  format: z.enum(['csv', 'xlsx', 'pdf']),
  columns: z.array(z.string().min(1).max(64)).max(60).optional(),
  title: z.string().max(120).optional(),
  locale: z.enum(['en', 'ar']).default('en'),
  landscape: z.boolean().default(true),
  includeSummary: z.boolean().default(true),
  paperSize: z.enum(['A4', 'Letter']).default('A4'),
});
export type TableExportRequest = z.infer<typeof TableExportRequest>;

export const TableImportRequest = z.object({
  table: z.string().min(1).max(64),
  format: z.enum(['csv', 'xlsx']),
  /** CSV text or base64-encoded XLSX bytes. */
  data: z.string().max(20_000_000),
  dryRun: z.boolean().default(true),
});
export type TableImportRequest = z.infer<typeof TableImportRequest>;

export const TableAddOptionInput = z.object({
  table: z.string().min(1).max(64),
  field: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  labelAr: z.string().trim().max(120).optional(),
  value: z.string().trim().max(120).optional(),
});
export type TableAddOptionInput = z.infer<typeof TableAddOptionInput>;

export const BackupRestoreInput = z.object({ path: z.string().min(1).max(1024) });
export const SettingsInput = z.object({
  leaveApproverMandatory: z.boolean(),
  defaultLeavePeriodFromMonth: z.number().int().min(1).max(12),
  workStart: TimeSchema,
  workEnd: TimeSchema,
  standardHours: z.number().positive().max(24),
  fullDayMinHours: z.number().positive().max(24),
  halfDayMinHours: z.number().positive().max(24),
  graceMinutesLate: z.number().int().min(0).max(240),
  graceMinutesEarly: z.number().int().min(0).max(240),
  absenceAlertThreshold: z.number().int().min(1).max(60),
  employeeIdPrefix: z.string().min(1).max(10).regex(/^[A-Z0-9-]+$/),
  weeklyOffs: z.array(z.number().int().min(0).max(6)).max(7),
  notifyDesktop: z.boolean(),
  notifyEmail: z.boolean(),
  locale: z.enum(['en', 'ar']),
});
export type SettingsInput = z.infer<typeof SettingsInput>;
