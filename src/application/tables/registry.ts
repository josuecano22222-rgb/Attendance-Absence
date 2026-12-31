/**
 * Declarative registry of every manageable table in the system.
 *
 * Each entry describes:
 *  - read SQL (FROM, field expressions, searchable fields, default sort, group-by),
 *  - bilingual labels (English source + Arabic) for table names, columns and option values,
 *  - write behavior (generic SQL CRUD or delegation to a domain service to preserve invariants),
 *  - permission entity, row scoping, immutability and import/export capabilities.
 *
 * Field names are the API and export keys. SQL expressions are literals from this file only,
 * never user input, so filtering and sorting cannot inject SQL.
 */
import type { ListEntity } from '../../infrastructure/repositories/listing';
import type { Entity } from '../../domain/permissions';

export type TableGroup = 'organization' | 'people' | 'attendance' | 'leave' | 'system';
export type FieldType = 'text' | 'number' | 'date' | 'datetime' | 'bool' | 'select' | 'textarea' | 'code' | 'json';

export interface TableOption {
  value: string;
  label: string;
  labelAr: string;
}

export interface TableField {
  key: string;
  label: string;
  labelAr: string;
  expr: string;
  type: FieldType;
  /** Column name on the table's write table. Present only for writable fields. */
  column?: string;
  editable?: boolean;
  /** Accepted as a create input for domain-managed tables (even without a writable DB column). */
  input?: boolean;
  required?: boolean;
  options?: TableOption[];
  /** Allows users to add new custom options inline from the dropdown. */
  extensible?: boolean;
  /** Show in the default column set. */
  list?: boolean;
  /** Serialize as a JSON array on write (e.g. weekly_offs). */
  jsonArray?: boolean;
  default?: string | number | boolean | number[] | null;
  hint?: string;
  hintAr?: string;
}

export interface TableDef extends ListEntity {
  key: string;
  label: string;
  labelAr: string;
  group: TableGroup;
  entity: Entity;
  /** Physical table used for generic inserts/updates/deletes. */
  writeTable?: string;
  /** Primary key column on writeTable (defaults to 'id'). */
  idColumn?: string;
  fields: Record<string, TableField>;
  /** Ordered list of columns shown by default. */
  listFields: string[];
  /** SQL expression yielding the employee id for row-level scoping of non-HR users. */
  scopeExpr?: string;
  /** SQL expression yielding the user id for row-level scoping (notification inbox). */
  userScopeExpr?: string;
  /** True for append-only tables protected by database triggers. */
  immutable?: boolean;
  /** Disables all mutations through the table workspace. */
  readOnly?: boolean;
  createMode?: 'generic' | 'domain';
  updateMode?: 'generic' | 'domain' | 'none';
  deleteMode?: 'generic' | 'void' | 'none';
  /** Whether the table has a create/update/delete timestamp to maintain. */
  hasTimestamps?: boolean;
  importable?: boolean;
  exportable?: boolean;
  /** Sequence name when the table participates in generated numbering. */
  sequence?: string;
}

const YES_NO: TableOption[] = [
  { value: '1', label: 'Yes', labelAr: 'نعم' },
  { value: '0', label: 'No', labelAr: 'لا' },
];

const ABSENCE_REASONS: TableOption[] = [
  { value: 'Sick', label: 'Sick', labelAr: 'مرضي' },
  { value: 'Personal', label: 'Personal', labelAr: 'ظرف شخصي' },
  { value: 'Emergency', label: 'Emergency', labelAr: 'طارئ' },
  { value: 'Unexcused', label: 'Unexcused', labelAr: 'بدون عذر' },
];

const NOTIFICATION_KINDS: TableOption[] = [
  { value: 'info', label: 'Info', labelAr: 'معلومة' },
  { value: 'leave_submitted', label: 'Leave submitted', labelAr: 'طلب إجازة مرسل' },
  { value: 'leave_decided', label: 'Leave decided', labelAr: 'قرار طلب إجازة' },
  { value: 'attendance_alert', label: 'Attendance alert', labelAr: 'تنبيه حضور' },
  { value: 'expiry_reminder', label: 'Expiry reminder', labelAr: 'تذكير انتهاء رصيد' },
];

const ENTITY_OPTIONS: TableOption[] = [
  { value: 'employee', label: 'Employee', labelAr: 'موظف' },
  { value: 'department', label: 'Department', labelAr: 'قسم' },
  { value: 'attendance', label: 'Attendance', labelAr: 'حضور' },
  { value: 'leave_application', label: 'Leave application', labelAr: 'طلب إجازة' },
  { value: 'leave_allocation', label: 'Leave allocation', labelAr: 'تخصيص إجازة' },
];

const EMPLOYEE_STATUS: TableOption[] = [
  { value: 'active', label: 'Active', labelAr: 'نشط' },
  { value: 'inactive', label: 'Inactive', labelAr: 'غير نشط' },
  { value: 'suspended', label: 'Suspended', labelAr: 'موقوف' },
  { value: 'left', label: 'Left', labelAr: 'منتهي الخدمة' },
];

const EMPLOYMENT_TYPE: TableOption[] = [
  { value: 'full_time', label: 'Full time', labelAr: 'دوام كامل' },
  { value: 'part_time', label: 'Part time', labelAr: 'دوام جزئي' },
  { value: 'contract', label: 'Contract', labelAr: 'عقد' },
  { value: 'intern', label: 'Intern', labelAr: 'متدرب' },
];

const GENDER: TableOption[] = [
  { value: 'female', label: 'Female', labelAr: 'أنثى' },
  { value: 'male', label: 'Male', labelAr: 'ذكر' },
  { value: 'other', label: 'Other', labelAr: 'أخرى' },
];

const ATTENDANCE_STATUS: TableOption[] = [
  { value: 'present', label: 'Present', labelAr: 'حاضر' },
  { value: 'absent', label: 'Absent', labelAr: 'غائب' },
  { value: 'on_leave', label: 'On leave', labelAr: 'في إجازة' },
  { value: 'half_day', label: 'Half day', labelAr: 'نصف يوم' },
  { value: 'work_from_home', label: 'Work from home', labelAr: 'عمل من المنزل' },
];

const ATTENDANCE_SOURCE: TableOption[] = [
  { value: 'manual', label: 'Manual', labelAr: 'يدوي' },
  { value: 'auto_checkin', label: 'Auto check-in', labelAr: 'تسجيل دخول تلقائي' },
  { value: 'auto_absent', label: 'Auto absent', labelAr: 'غياب تلقائي' },
  { value: 'leave', label: 'Leave', labelAr: 'إجازة' },
  { value: 'request', label: 'Request', labelAr: 'طلب' },
  { value: 'import', label: 'Import', labelAr: 'استيراد' },
];

const REQUEST_STATUS: TableOption[] = [
  { value: 'open', label: 'Open', labelAr: 'معلق' },
  { value: 'approved', label: 'Approved', labelAr: 'معتمد' },
  { value: 'rejected', label: 'Rejected', labelAr: 'مرفوض' },
  { value: 'cancelled', label: 'Cancelled', labelAr: 'ملغي' },
];

const LEDGER_TX: TableOption[] = [
  { value: 'allocation', label: 'Allocation', labelAr: 'تخصيص' },
  { value: 'application', label: 'Application', labelAr: 'طلب إجازة' },
  { value: 'carry_forward', label: 'Carry forward', labelAr: 'ترحيل' },
  { value: 'expiry', label: 'Expiry', labelAr: 'انتهاء صلاحية' },
  { value: 'reversal', label: 'Reversal', labelAr: 'عكس قيد' },
  { value: 'compensatory', label: 'Compensatory', labelAr: 'إجازة تعويضية' },
];

const ROLES: TableOption[] = [
  { value: 'employee', label: 'Employee', labelAr: 'موظف' },
  { value: 'leave_approver', label: 'Leave approver', labelAr: 'معتمد الإجازات' },
  { value: 'hr_user', label: 'HR user', labelAr: 'مستخدم موارد بشرية' },
  { value: 'hr_manager', label: 'HR manager', labelAr: 'مدير الموارد البشرية' },
  { value: 'system_admin', label: 'System admin', labelAr: 'مدير النظام' },
];

type FieldSpec = [key: string, label: string, labelAr: string, expr: string, type: FieldType, extra?: Partial<TableField>];

function makeFields(specs: FieldSpec[]): Record<string, TableField> {
  const out: Record<string, TableField> = {};
  for (const [key, label, labelAr, expr, type, extra] of specs) {
    out[key] = { key, label, labelAr, expr, type, ...extra };
  }
  return out;
}

function table(def: Omit<TableDef, 'fields' | 'from' | 'idExpr' | 'searchable' | 'defaultSort' | 'listFields' | 'groupBy'> & {
  fields: FieldSpec[];
  from: string;
  idExpr: string;
  searchable: string[];
  defaultSort: { field: string; dir: 'asc' | 'desc' };
  listFields: string[];
  groupBy?: string[];
}): TableDef {
  const { fields: specs, ...rest } = def;
  const fields = makeFields(specs);
  // The default list columns always include the generated row number, handled by the UI.
  for (const k of rest.listFields) {
    if (!fields[k]) throw new Error(`Table ${def.key} lists unknown field "${k}"`);
    fields[k]!.list = true;
  }
  return { ...rest, fields };
}

const EMPLOYEE_JOIN = `FROM employees e
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN designations g ON g.id = e.designation_id
  LEFT JOIN branches b ON b.id = e.branch_id
  LEFT JOIN employees r ON r.id = e.reports_to_id`;

export const TABLE_GROUPS: { key: TableGroup; label: string; labelAr: string }[] = [
  { key: 'organization', label: 'Organization', labelAr: 'الهيكل التنظيمي' },
  { key: 'people', label: 'People', labelAr: 'الموظفون' },
  { key: 'attendance', label: 'Attendance', labelAr: 'الحضور' },
  { key: 'leave', label: 'Leave', labelAr: 'الإجازات' },
  { key: 'system', label: 'System', labelAr: 'النظام' },
];

export const TABLE_REGISTRY: Record<string, TableDef> = {
  // ---------- Organization ----------
  departments: table({
    key: 'departments', label: 'Departments', labelAr: 'الأقسام', group: 'organization', entity: 'department',
    writeTable: 'departments', hasTimestamps: true, importable: true, exportable: true,
    from: 'FROM departments d LEFT JOIN departments p ON p.id = d.parent_id LEFT JOIN leave_block_lists bl ON bl.id = d.leave_block_list_id',
    idExpr: 'd.id', searchable: ['d.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'parent', 'is_group', 'leave_block_list'],
    fields: [
      ['id', 'ID', 'المعرّف', 'd.id', 'text'],
      ['name', 'Department', 'القسم', 'd.name', 'text', { column: 'name', editable: true, required: true }],
      ['parent_id', 'Parent ID', 'معرّف القسم الأب', 'coalesce(d.parent_id, \'\')', 'text', { column: 'parent_id', editable: true }],
      ['parent', 'Parent', 'القسم الأب', "coalesce(p.name, '')", 'text'],
      ['is_group', 'Is group', 'مجموعة', 'd.is_group', 'bool', { column: 'is_group', editable: true, options: YES_NO, default: false }],
      ['leave_block_list_id', 'Block list ID', 'معرّف قائمة الحظر', "coalesce(d.leave_block_list_id, '')", 'text', { column: 'leave_block_list_id', editable: true }],
      ['leave_block_list', 'Block list', 'قائمة الحظر', "coalesce(bl.name, '')", 'text'],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'd.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'd.updated_at', 'datetime'],
    ],
  }),
  designations: table({
    key: 'designations', label: 'Designations', labelAr: 'المسميات الوظيفية', group: 'organization', entity: 'designation',
    writeTable: 'designations', importable: true, exportable: true,
    from: 'FROM designations d', idExpr: 'd.id', searchable: ['d.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'created_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'd.id', 'text'],
      ['name', 'Designation', 'المسمى الوظيفي', 'd.name', 'text', { column: 'name', editable: true, required: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'd.created_at', 'datetime'],
    ],
  }),
  branches: table({
    key: 'branches', label: 'Branches', labelAr: 'الفروع', group: 'organization', entity: 'branch',
    writeTable: 'branches', importable: true, exportable: true,
    from: 'FROM branches b', idExpr: 'b.id', searchable: ['b.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'created_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'b.id', 'text'],
      ['name', 'Branch', 'الفرع', 'b.name', 'text', { column: 'name', editable: true, required: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'b.created_at', 'datetime'],
    ],
  }),
  holiday_lists: table({
    key: 'holiday_lists', label: 'Holiday lists', labelAr: 'قوائم العطل', group: 'organization', entity: 'holiday_list',
    writeTable: 'holiday_lists', hasTimestamps: true, importable: true, exportable: true,
    from: 'FROM holiday_lists h', idExpr: 'h.id', searchable: ['h.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'from_date', 'to_date', 'weekly_offs'],
    fields: [
      ['id', 'ID', 'المعرّف', 'h.id', 'text'],
      ['name', 'Holiday list', 'قائمة العطل', 'h.name', 'text', { column: 'name', editable: true, required: true }],
      ['from_date', 'From', 'من', 'h.from_date', 'date', { column: 'from_date', editable: true, required: true }],
      ['to_date', 'To', 'إلى', 'h.to_date', 'date', { column: 'to_date', editable: true, required: true }],
      ['weekly_offs', 'Weekly off days', 'أيام الراحة الأسبوعية', 'h.weekly_offs', 'json', { column: 'weekly_offs', editable: true, jsonArray: true, default: [0, 6], hint: 'Comma-separated 0 = Sunday … 6 = Saturday', hintAr: 'مفصولة بفواصل، 0 = الأحد … 6 = السبت' }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'h.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'h.updated_at', 'datetime'],
    ],
  }),
  holidays: table({
    key: 'holidays', label: 'Holidays', labelAr: 'العطل', group: 'organization', entity: 'holiday_list',
    writeTable: 'holidays', importable: true, exportable: true,
    from: 'FROM holidays h JOIN holiday_lists hl ON hl.id = h.holiday_list_id',
    idExpr: 'h.id', searchable: ['h.description', 'hl.name'], defaultSort: { field: 'holiday_date', dir: 'desc' },
    listFields: ['holiday_list', 'holiday_date', 'description', 'is_weekly_off'],
    fields: [
      ['id', 'ID', 'المعرّف', 'h.id', 'text'],
      ['holiday_list_id', 'Holiday list ID', 'معرّف قائمة العطل', 'h.holiday_list_id', 'text', { column: 'holiday_list_id', editable: true, required: true }],
      ['holiday_list', 'Holiday list', 'قائمة العطل', 'hl.name', 'text'],
      ['holiday_date', 'Date', 'التاريخ', 'h.holiday_date', 'date', { column: 'holiday_date', editable: true, required: true }],
      ['description', 'Description', 'الوصف', 'h.description', 'text', { column: 'description', editable: true, required: true }],
      ['is_weekly_off', 'Weekly off', 'راحة أسبوعية', 'h.is_weekly_off', 'bool', { column: 'is_weekly_off', editable: true, options: YES_NO, default: false }],
    ],
  }),

  // ---------- People ----------
  employees: table({
    key: 'employees', label: 'Employees', labelAr: 'الموظفون', group: 'people', entity: 'employee',
    writeTable: 'employees', hasTimestamps: true, importable: true, exportable: true, createMode: 'domain', updateMode: 'domain',
    deleteMode: 'generic', sequence: 'employee', scopeExpr: 'e.id',
    from: EMPLOYEE_JOIN,
    idExpr: 'e.id',
    searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)", 'e.work_email'],
    defaultSort: { field: 'employee_number', dir: 'asc' },
    listFields: ['employee_number', 'full_name', 'department', 'designation', 'branch', 'status', 'date_of_joining'],
    groupBy: ['status', 'department', 'designation', 'branch', 'employment_type'],
    fields: [
      ['id', 'ID', 'المعرّف', 'e.id', 'text'],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['first_name', 'First name', 'الاسم الأول', 'e.first_name', 'text', { column: 'first_name', editable: true, required: true }],
      ['middle_name', 'Middle name', 'الاسم الأوسط', "coalesce(e.middle_name, '')", 'text', { column: 'middle_name', editable: true }],
      ['last_name', 'Last name', 'اسم العائلة', 'e.last_name', 'text', { column: 'last_name', editable: true, required: true }],
      ['full_name', 'Full name', 'الاسم الكامل', "trim(e.first_name || ' ' || coalesce(e.middle_name || ' ', '') || e.last_name)", 'text'],
      ['gender', 'Gender', 'الجنس', "coalesce(e.gender, '')", 'select', { column: 'gender', editable: true, options: GENDER, extensible: true }],
      ['date_of_birth', 'Date of birth', 'تاريخ الميلاد', "coalesce(e.date_of_birth, '')", 'date', { column: 'date_of_birth', editable: true }],
      ['date_of_joining', 'Date of joining', 'تاريخ التعيين', 'e.date_of_joining', 'date', { column: 'date_of_joining', editable: true, required: true }],
      ['status', 'Status', 'الحالة', 'e.status', 'select', { column: 'status', editable: true, options: EMPLOYEE_STATUS, default: 'active' }],
      ['relieving_date', 'Relieving date', 'تاريخ إنهاء الخدمة', "coalesce(e.relieving_date, '')", 'date', { column: 'relieving_date', editable: true }],
      ['department_id', 'Department ID', 'معرّف القسم', "coalesce(e.department_id, '')", 'text', { column: 'department_id', editable: true }],
      ['department', 'Department', 'القسم', "coalesce(d.name, '')", 'text'],
      ['designation_id', 'Designation ID', 'معرّف المسمى', "coalesce(e.designation_id, '')", 'text', { column: 'designation_id', editable: true }],
      ['designation', 'Designation', 'المسمى الوظيفي', "coalesce(g.name, '')", 'text'],
      ['branch_id', 'Branch ID', 'معرّف الفرع', "coalesce(e.branch_id, '')", 'text', { column: 'branch_id', editable: true }],
      ['branch', 'Branch', 'الفرع', "coalesce(b.name, '')", 'text'],
      ['employment_type', 'Employment type', 'نوع التوظيف', 'e.employment_type', 'select', { column: 'employment_type', editable: true, options: EMPLOYMENT_TYPE, extensible: true, default: 'full_time' }],
      ['reports_to_id', 'Reports to ID', 'معرّف المدير', "coalesce(e.reports_to_id, '')", 'text', { column: 'reports_to_id', editable: true }],
      ['reports_to', 'Reports to', 'يتبع لـ', "coalesce(r.first_name || ' ' || r.last_name, '')", 'text'],
      ['user_id', 'User ID', 'معرّف المستخدم', "coalesce(e.user_id, '')", 'text', { column: 'user_id', editable: true }],
      ['leave_approver_user_id', 'Leave approver ID', 'معرّف معتمد الإجازات', "coalesce(e.leave_approver_user_id, '')", 'text', { column: 'leave_approver_user_id', editable: true }],
      ['holiday_list_id', 'Holiday list ID', 'معرّف قائمة العطل', "coalesce(e.holiday_list_id, '')", 'text', { column: 'holiday_list_id', editable: true }],
      ['default_leave_policy_id', 'Leave policy ID', 'معرّف سياسة الإجازات', "coalesce(e.default_leave_policy_id, '')", 'text', { column: 'default_leave_policy_id', editable: true }],
      ['work_email', 'Work email', 'البريد الإلكتروني', "coalesce(e.work_email, '')", 'text', { column: 'work_email', editable: true }],
      ['phone', 'Phone', 'الهاتف', "coalesce(e.phone, '')", 'text', { column: 'phone', editable: true }],
      ['emergency_contact_name', 'Emergency contact', 'جهة الاتصال الطارئة', "coalesce(e.emergency_contact_name, '')", 'text', { column: 'emergency_contact_name', editable: true }],
      ['emergency_contact_phone', 'Emergency phone', 'هاتف الطوارئ', "coalesce(e.emergency_contact_phone, '')", 'text', { column: 'emergency_contact_phone', editable: true }],
      ['address', 'Address', 'العنوان', "coalesce(e.address, '')", 'textarea', { column: 'address', editable: true }],
      ['attendance_device_id', 'Device ID', 'معرّف جهاز الحضور', "coalesce(e.attendance_device_id, '')", 'text', { column: 'attendance_device_id', editable: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'e.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'e.updated_at', 'datetime'],
    ],
  }),

  // ---------- Attendance ----------
  employee_checkins: table({
    key: 'employee_checkins', label: 'Check-ins', labelAr: 'سجلات البصمة', group: 'attendance', entity: 'checkin',
    writeTable: 'employee_checkins', importable: true, exportable: true, scopeExpr: 'e.id',
    from: 'FROM employee_checkins c JOIN employees e ON e.id = c.employee_id',
    idExpr: 'c.id', searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)"],
    defaultSort: { field: 'timestamp_utc', dir: 'desc' },
    listFields: ['attendance_date', 'employee_number', 'employee_name', 'log_type', 'timestamp_utc', 'source', 'notes'],
    fields: [
      ['id', 'ID', 'المعرّف', 'c.id', 'text'],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'c.employee_id', 'text', { column: 'employee_id', editable: true, required: true }],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['timestamp_utc', 'Timestamp (UTC)', 'الوقت (UTC)', 'c.timestamp_utc', 'datetime', { column: 'timestamp_utc', editable: true, required: true }],
      ['attendance_date', 'Date', 'التاريخ', 'c.attendance_date', 'date', { column: 'attendance_date', editable: true, required: true }],
      ['log_type', 'Log type', 'نوع التسجيل', 'c.log_type', 'select', { column: 'log_type', editable: true, required: true, options: [{ value: 'IN', label: 'IN', labelAr: 'دخول' }, { value: 'OUT', label: 'OUT', labelAr: 'خروج' }] }],
      ['source', 'Source', 'المصدر', 'c.source', 'select', { column: 'source', editable: true, options: [{ value: 'manual', label: 'Manual', labelAr: 'يدوي' }, { value: 'kiosk', label: 'Kiosk', labelAr: 'جهاز' }, { value: 'import', label: 'Import', labelAr: 'استيراد' }], default: 'manual' }],
      ['notes', 'Notes', 'ملاحظات', "coalesce(c.notes, '')", 'textarea', { column: 'notes', editable: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'c.created_at', 'datetime'],
    ],
  }),
  attendance: table({
    key: 'attendance', label: 'Attendance', labelAr: 'سجلات الحضور', group: 'attendance', entity: 'attendance',
    writeTable: 'attendance', hasTimestamps: true, importable: true, exportable: true, createMode: 'domain',
    deleteMode: 'void', scopeExpr: 'e.id',
    from: `FROM attendance a JOIN employees e ON e.id = a.employee_id
      LEFT JOIN departments d ON d.id = e.department_id
      LEFT JOIN leave_types lt ON lt.id = a.leave_type_id`,
    idExpr: 'a.id', baseWhere: 'a.docstatus != 2',
    searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)"],
    defaultSort: { field: 'attendance_date', dir: 'desc' },
    listFields: ['attendance_date', 'employee_number', 'employee_name', 'department', 'status', 'working_hours', 'late_entry', 'early_exit', 'source'],
    groupBy: ['status', 'department', 'source'],
    fields: [
      ['id', 'ID', 'المعرّف', 'a.id', 'text'],
      ['attendance_date', 'Date', 'التاريخ', 'a.attendance_date', 'date', { column: 'attendance_date', editable: true, required: true }],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'a.employee_id', 'text', { column: 'employee_id', editable: true, required: true }],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['department', 'Department', 'القسم', "coalesce(d.name, '')", 'text'],
      ['status', 'Status', 'الحالة', 'a.status', 'select', { column: 'status', editable: true, required: true, options: ATTENDANCE_STATUS }],
      ['working_hours', 'Working hours', 'ساعات العمل', 'a.working_hours', 'number', { column: 'working_hours', editable: true, default: 0 }],
      ['leave_type_id', 'Leave type ID', 'معرّف نوع الإجازة', "coalesce(a.leave_type_id, '')", 'text', { column: 'leave_type_id', editable: true }],
      ['leave_type', 'Leave type', 'نوع الإجازة', "coalesce(lt.name, '')", 'text'],
      ['leave_application_id', 'Leave application ID', 'معرّف طلب الإجازة', "coalesce(a.leave_application_id, '')", 'text'],
      ['late_entry', 'Late entry', 'تأخير الحضور', 'a.late_entry', 'bool', { column: 'late_entry', editable: true, options: YES_NO }],
      ['early_exit', 'Early exit', 'انصراف مبكر', 'a.early_exit', 'bool', { column: 'early_exit', editable: true, options: YES_NO }],
      ['absence_reason', 'Absence reason', 'سبب الغياب', "coalesce(a.absence_reason, '')", 'select', { column: 'absence_reason', editable: true, options: ABSENCE_REASONS, extensible: true }],
      ['source', 'Source', 'المصدر', 'a.source', 'select', { column: 'source', editable: true, options: ATTENDANCE_SOURCE, default: 'manual' }],
      ['docstatus', 'Docstatus', 'حالة المستند', 'a.docstatus', 'number', { column: 'docstatus', editable: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'a.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'a.updated_at', 'datetime'],
    ],
  }),
  attendance_requests: table({
    key: 'attendance_requests', label: 'Attendance requests', labelAr: 'طلبات الحضور', group: 'attendance', entity: 'attendance_request',
    writeTable: 'attendance_requests', hasTimestamps: true, importable: true, exportable: true, scopeExpr: 'e.id',
    from: `FROM attendance_requests ar JOIN employees e ON e.id = ar.employee_id
      LEFT JOIN users u ON u.id = ar.approver_user_id`,
    idExpr: 'ar.id', searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)"],
    defaultSort: { field: 'created_at', dir: 'desc' },
    listFields: ['employee_number', 'employee_name', 'from_date', 'to_date', 'reason', 'status', 'decision_note'],
    groupBy: ['status', 'reason'],
    fields: [
      ['id', 'ID', 'المعرّف', 'ar.id', 'text'],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'ar.employee_id', 'text', { column: 'employee_id', editable: true, required: true }],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['from_date', 'From', 'من', 'ar.from_date', 'date', { column: 'from_date', editable: true, required: true }],
      ['to_date', 'To', 'إلى', 'ar.to_date', 'date', { column: 'to_date', editable: true, required: true }],
      ['reason', 'Reason', 'السبب', 'ar.reason', 'select', { column: 'reason', editable: true, required: true, options: [
        { value: 'on_duty', label: 'On duty', labelAr: 'مهمة عمل' },
        { value: 'work_from_home', label: 'Work from home', labelAr: 'عمل من المنزل' },
        { value: 'missed_punch', label: 'Missed punch', labelAr: 'نسيان التسجيل' },
      ] }],
      ['explanation', 'Explanation', 'التوضيح', 'ar.explanation', 'textarea', { column: 'explanation', editable: true, required: true }],
      ['status', 'Status', 'الحالة', 'ar.status', 'select', { column: 'status', editable: true, options: REQUEST_STATUS, default: 'open' }],
      ['approver_user_id', 'Approver ID', 'معرّف المعتمد', "coalesce(ar.approver_user_id, '')", 'text', { column: 'approver_user_id', editable: true }],
      ['approver', 'Approver', 'المعتمد', "coalesce(u.full_name, '')", 'text'],
      ['decision_note', 'Decision note', 'ملاحظة القرار', "coalesce(ar.decision_note, '')", 'text', { column: 'decision_note', editable: true }],
      ['decided_at', 'Decided at', 'تاريخ القرار', "coalesce(ar.decided_at, '')", 'datetime'],
      ['docstatus', 'Docstatus', 'حالة المستند', 'ar.docstatus', 'number', { column: 'docstatus', editable: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'ar.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'ar.updated_at', 'datetime'],
    ],
  }),

  // ---------- Leave ----------
  leave_types: table({
    key: 'leave_types', label: 'Leave types', labelAr: 'أنواع الإجازات', group: 'leave', entity: 'leave_type',
    writeTable: 'leave_types', hasTimestamps: true, importable: true, exportable: true,
    from: 'FROM leave_types lt', idExpr: 'lt.id', searchable: ['lt.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'max_leaves_allowed', 'is_carry_forward', 'is_half_day_allowed', 'is_compensatory', 'color'],
    fields: [
      ['id', 'ID', 'المعرّف', 'lt.id', 'text'],
      ['name', 'Leave type', 'نوع الإجازة', 'lt.name', 'text', { column: 'name', editable: true, required: true }],
      ['max_leaves_allowed', 'Max leaves allowed', 'الحد الأقصى للأيام', 'lt.max_leaves_allowed', 'number', { column: 'max_leaves_allowed', editable: true }],
      ['max_continuous_days', 'Max continuous days', 'أقصى أيام متتالية', 'lt.max_continuous_days', 'number', { column: 'max_continuous_days', editable: true }],
      ['is_carry_forward', 'Carry forward', 'قابلة للترحيل', 'lt.is_carry_forward', 'bool', { column: 'is_carry_forward', editable: true, options: YES_NO, default: false }],
      ['carry_forward_expiry_days', 'Carry forward expiry (days)', 'انتهاء الترحيل (أيام)', 'lt.carry_forward_expiry_days', 'number', { column: 'carry_forward_expiry_days', editable: true }],
      ['max_carry_forward', 'Max carry forward', 'أقصى ترحيل', 'lt.max_carry_forward', 'number', { column: 'max_carry_forward', editable: true }],
      ['is_leave_without_pay', 'Without pay', 'بدون راتب', 'lt.is_leave_without_pay', 'bool', { column: 'is_leave_without_pay', editable: true, options: YES_NO, default: false }],
      ['allow_negative_balance', 'Allow negative balance', 'السماح برصيد سالب', 'lt.allow_negative_balance', 'bool', { column: 'allow_negative_balance', editable: true, options: YES_NO, default: false }],
      ['include_holidays', 'Include holidays', 'احتساب العطل', 'lt.include_holidays', 'bool', { column: 'include_holidays', editable: true, options: YES_NO, default: false }],
      ['is_half_day_allowed', 'Half day allowed', 'نصف يوم مسموح', 'lt.is_half_day_allowed', 'bool', { column: 'is_half_day_allowed', editable: true, options: YES_NO, default: true }],
      ['applicable_after_days', 'Applicable after (days)', 'تُطبق بعد (أيام)', 'lt.applicable_after_days', 'number', { column: 'applicable_after_days', editable: true, default: 0 }],
      ['allow_over_application', 'Allow over-application', 'السماح بتجاوز الرصيد', 'lt.allow_over_application', 'bool', { column: 'allow_over_application', editable: true, options: YES_NO, default: false }],
      ['is_compensatory', 'Compensatory', 'تعويضية', 'lt.is_compensatory', 'bool', { column: 'is_compensatory', editable: true, options: YES_NO, default: false }],
      ['color', 'Color', 'اللون', 'lt.color', 'code', { column: 'color', editable: true, default: '#2563eb' }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'lt.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'lt.updated_at', 'datetime'],
    ],
  }),
  leave_periods: table({
    key: 'leave_periods', label: 'Leave periods', labelAr: 'فترات الإجازات', group: 'leave', entity: 'leave_period',
    writeTable: 'leave_periods', importable: true, exportable: true,
    from: 'FROM leave_periods p', idExpr: 'p.id', searchable: ['p.name'], defaultSort: { field: 'from_date', dir: 'desc' },
    listFields: ['name', 'from_date', 'to_date', 'is_active'],
    fields: [
      ['id', 'ID', 'المعرّف', 'p.id', 'text'],
      ['name', 'Leave period', 'فترة الإجازة', 'p.name', 'text', { column: 'name', editable: true, required: true }],
      ['from_date', 'From', 'من', 'p.from_date', 'date', { column: 'from_date', editable: true, required: true }],
      ['to_date', 'To', 'إلى', 'p.to_date', 'date', { column: 'to_date', editable: true, required: true }],
      ['is_active', 'Active', 'نشطة', 'p.is_active', 'bool', { column: 'is_active', editable: true, options: YES_NO, default: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'p.created_at', 'datetime'],
    ],
  }),
  leave_policies: table({
    key: 'leave_policies', label: 'Leave policies', labelAr: 'سياسات الإجازات', group: 'leave', entity: 'leave_policy',
    writeTable: 'leave_policies', importable: true, exportable: true,
    from: 'FROM leave_policies p', idExpr: 'p.id', searchable: ['p.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'created_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'p.id', 'text'],
      ['name', 'Leave policy', 'سياسة الإجازات', 'p.name', 'text', { column: 'name', editable: true, required: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'p.created_at', 'datetime'],
    ],
  }),
  leave_policy_details: table({
    key: 'leave_policy_details', label: 'Leave policy details', labelAr: 'تفاصيل سياسات الإجازات', group: 'leave', entity: 'leave_policy',
    writeTable: 'leave_policy_details', importable: true, exportable: true,
    from: `FROM leave_policy_details d JOIN leave_policies p ON p.id = d.policy_id
      JOIN leave_types lt ON lt.id = d.leave_type_id`,
    idExpr: 'd.id', searchable: ['p.name', 'lt.name'], defaultSort: { field: 'policy', dir: 'asc' },
    listFields: ['policy', 'leave_type', 'annual_allocation'],
    fields: [
      ['id', 'ID', 'المعرّف', 'd.id', 'text'],
      ['policy_id', 'Policy ID', 'معرّف السياسة', 'd.policy_id', 'text', { column: 'policy_id', editable: true, required: true }],
      ['policy', 'Leave policy', 'سياسة الإجازات', 'p.name', 'text'],
      ['leave_type_id', 'Leave type ID', 'معرّف نوع الإجازة', 'd.leave_type_id', 'text', { column: 'leave_type_id', editable: true, required: true }],
      ['leave_type', 'Leave type', 'نوع الإجازة', 'lt.name', 'text'],
      ['annual_allocation', 'Annual allocation', 'التخصيص السنوي', 'd.annual_allocation', 'number', { column: 'annual_allocation', editable: true, required: true }],
    ],
  }),
  leave_allocations: table({
    key: 'leave_allocations', label: 'Leave allocations', labelAr: 'تخصيصات الإجازات', group: 'leave', entity: 'leave_allocation',
    writeTable: 'leave_allocations', createMode: 'domain', updateMode: 'none', deleteMode: 'none',
    importable: true, exportable: true, scopeExpr: 'e.id',
    from: `FROM leave_allocations a JOIN employees e ON e.id = a.employee_id
      JOIN leave_types lt ON lt.id = a.leave_type_id
      LEFT JOIN leave_periods lp ON lp.id = a.leave_period_id`,
    idExpr: 'a.id', searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)", 'lt.name'],
    defaultSort: { field: 'from_date', dir: 'desc' },
    listFields: ['employee_number', 'employee_name', 'leave_type', 'from_date', 'to_date', 'new_leaves', 'carry_forwarded_leaves', 'total_leaves'],
    groupBy: ['leave_type'],
    fields: [
      ['id', 'ID', 'المعرّف', 'a.id', 'text'],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'a.employee_id', 'text', { input: true, required: true }],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['leave_type_id', 'Leave type ID', 'معرّف نوع الإجازة', 'a.leave_type_id', 'text', { input: true, required: true }],
      ['leave_type', 'Leave type', 'نوع الإجازة', 'lt.name', 'text'],
      ['leave_period_id', 'Leave period ID', 'معرّف الفترة', "coalesce(a.leave_period_id, '')", 'text'],
      ['from_date', 'From', 'من', 'a.from_date', 'date', { input: true }],
      ['to_date', 'To', 'إلى', 'a.to_date', 'date', { input: true }],
      ['from', 'From', 'من', 'a.from_date', 'date', { input: true, required: true }],
      ['to', 'To', 'إلى', 'a.to_date', 'date', { input: true, required: true }],
      ['new_leaves', 'New leaves', 'أيام جديدة', 'a.new_leaves', 'number', { input: true, required: true }],
      ['carry_forward', 'Carry forward', 'ترحيل', '0', 'bool', { input: true, options: YES_NO, default: false }],
      ['prorate', 'Pro-rate', 'تناسب', '0', 'bool', { input: true, options: YES_NO, default: false }],
      ['carry_forwarded_leaves', 'Carried forward', 'مرحّلة', 'a.carry_forwarded_leaves', 'number'],
      ['total_leaves', 'Total', 'الإجمالي', 'a.total_leaves', 'number'],
      ['docstatus', 'Docstatus', 'حالة المستند', 'a.docstatus', 'number'],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'a.created_at', 'datetime'],
    ],
  }),
  leave_applications: table({
    key: 'leave_applications', label: 'Leave applications', labelAr: 'طلبات الإجازات', group: 'leave', entity: 'leave_application',
    writeTable: 'leave_applications', hasTimestamps: true, createMode: 'domain', updateMode: 'none', deleteMode: 'void',
    importable: false, exportable: true, scopeExpr: 'e.id',
    from: `FROM leave_applications la JOIN employees e ON e.id = la.employee_id
      JOIN leave_types lt ON lt.id = la.leave_type_id
      LEFT JOIN departments d ON d.id = e.department_id`,
    idExpr: 'la.id', searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)", 'lt.name'],
    defaultSort: { field: 'posting_date', dir: 'desc' },
    listFields: ['employee_number', 'employee_name', 'leave_type', 'from_date', 'to_date', 'total_leave_days', 'half_day', 'status'],
    groupBy: ['status', 'leave_type', 'department'],
    fields: [
      ['id', 'ID', 'المعرّف', 'la.id', 'text'],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'la.employee_id', 'text', { input: true, required: true }],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['department', 'Department', 'القسم', "coalesce(d.name, '')", 'text'],
      ['leave_type_id', 'Leave type ID', 'معرّف نوع الإجازة', 'la.leave_type_id', 'text', { input: true, required: true }],
      ['leave_type', 'Leave type', 'نوع الإجازة', 'lt.name', 'text'],
      ['from_date', 'From', 'من', 'la.from_date', 'date'],
      ['to_date', 'To', 'إلى', 'la.to_date', 'date'],
      ['from', 'From', 'من', 'la.from_date', 'date', { input: true, required: true }],
      ['to', 'To', 'إلى', 'la.to_date', 'date', { input: true, required: true }],
      ['submit', 'Submit immediately', 'إرسال فوراً', '0', 'bool', { input: true, options: YES_NO, default: false }],
      ['half_day', 'Half day', 'نصف يوم', 'la.half_day', 'bool', { input: true, options: YES_NO, default: false }],
      ['half_day_date', 'Half-day date', 'تاريخ نصف اليوم', "coalesce(la.half_day_date, '')", 'date', { input: true }],
      ['total_leave_days', 'Days', 'الأيام', 'la.total_leave_days', 'number'],
      ['reason', 'Reason', 'السبب', 'la.reason', 'textarea', { input: true }],
      ['leave_approver_user_id', 'Approver ID', 'معرّف المعتمد', "coalesce(la.leave_approver_user_id, '')", 'text'],
      ['status', 'Status', 'الحالة', 'la.status', 'select', { options: REQUEST_STATUS }],
      ['posting_date', 'Posting date', 'تاريخ التسجيل', 'la.posting_date', 'date'],
      ['balance_before', 'Balance before', 'الرصيد قبل الطلب', 'la.balance_before', 'number'],
      ['decision_note', 'Decision note', 'ملاحظة القرار', "coalesce(la.decision_note, '')", 'text'],
      ['decided_at', 'Decided at', 'تاريخ القرار', "coalesce(la.decided_at, '')", 'datetime'],
      ['docstatus', 'Docstatus', 'حالة المستند', 'la.docstatus', 'number'],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'la.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'la.updated_at', 'datetime'],
    ],
  }),
  leave_ledger_entries: table({
    key: 'leave_ledger_entries', label: 'Leave ledger', labelAr: 'دفتر أرصدة الإجازات', group: 'leave', entity: 'leave_ledger',
    immutable: true, readOnly: true, exportable: true, scopeExpr: 'e.id',
    from: `FROM leave_ledger_entries l JOIN employees e ON e.id = l.employee_id
      JOIN leave_types lt ON lt.id = l.leave_type_id`,
    idExpr: 'l.id', searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)", 'lt.name'],
    defaultSort: { field: 'created_at', dir: 'desc' },
    listFields: ['employee_number', 'leave_type', 'transaction_type', 'leaves', 'from_date', 'expires_on', 'reference_type'],
    groupBy: ['transaction_type', 'leave_type'],
    fields: [
      ['id', 'ID', 'المعرّف', 'l.id', 'text'],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'l.employee_id', 'text'],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['leave_type_id', 'Leave type ID', 'معرّف نوع الإجازة', 'l.leave_type_id', 'text'],
      ['leave_type', 'Leave type', 'نوع الإجازة', 'lt.name', 'text'],
      ['transaction_type', 'Transaction', 'العملية', 'l.transaction_type', 'select', { options: LEDGER_TX }],
      ['leaves', 'Leaves', 'الأيام', 'l.leaves', 'number'],
      ['from_date', 'From', 'من', 'l.from_date', 'date'],
      ['to_date', 'To', 'إلى', "coalesce(l.to_date, '')", 'date'],
      ['expires_on', 'Expires on', 'تنتهي في', "coalesce(l.expires_on, '')", 'date'],
      ['reference_type', 'Reference', 'المرجع', 'l.reference_type', 'text'],
      ['reference_id', 'Reference ID', 'معرّف المرجع', 'l.reference_id', 'text'],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'l.created_at', 'datetime'],
    ],
  }),
  leave_block_lists: table({
    key: 'leave_block_lists', label: 'Leave block lists', labelAr: 'قوائم حظر الإجازات', group: 'leave', entity: 'leave_block_list',
    writeTable: 'leave_block_lists', importable: true, exportable: true,
    from: 'FROM leave_block_lists b', idExpr: 'b.id', searchable: ['b.name'], defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'created_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'b.id', 'text'],
      ['name', 'Block list', 'قائمة الحظر', 'b.name', 'text', { column: 'name', editable: true, required: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'b.created_at', 'datetime'],
    ],
  }),
  leave_block_dates: table({
    key: 'leave_block_dates', label: 'Leave block dates', labelAr: 'تواريخ حظر الإجازات', group: 'leave', entity: 'leave_block_list',
    writeTable: 'leave_block_dates', importable: true, exportable: true,
    from: 'FROM leave_block_dates d JOIN leave_block_lists b ON b.id = d.block_list_id',
    idExpr: 'd.id', searchable: ['b.name', 'd.reason'], defaultSort: { field: 'from_date', dir: 'desc' },
    listFields: ['block_list', 'from_date', 'to_date', 'reason'],
    fields: [
      ['id', 'ID', 'المعرّف', 'd.id', 'text'],
      ['block_list_id', 'Block list ID', 'معرّف قائمة الحظر', 'd.block_list_id', 'text', { column: 'block_list_id', editable: true, required: true }],
      ['block_list', 'Block list', 'قائمة الحظر', 'b.name', 'text'],
      ['from_date', 'From', 'من', 'd.from_date', 'date', { column: 'from_date', editable: true, required: true }],
      ['to_date', 'To', 'إلى', 'd.to_date', 'date', { column: 'to_date', editable: true, required: true }],
      ['reason', 'Reason', 'السبب', "coalesce(d.reason, '')", 'text', { column: 'reason', editable: true }],
    ],
  }),
  leave_block_allowed_users: table({
    key: 'leave_block_allowed_users', label: 'Block list exceptions', labelAr: 'استثناءات قائمة الحظر', group: 'leave', entity: 'leave_block_list',
    writeTable: 'leave_block_allowed_users', idColumn: '', updateMode: 'none', importable: true, exportable: true,
    from: `FROM leave_block_allowed_users au JOIN leave_block_lists b ON b.id = au.block_list_id
      JOIN users u ON u.id = au.user_id`,
    idExpr: "au.block_list_id || ':' || au.user_id",
    searchable: ['b.name', 'u.full_name', 'u.username'], defaultSort: { field: 'block_list', dir: 'asc' },
    listFields: ['block_list', 'full_name', 'username'],
    fields: [
      ['id', 'ID', 'المعرّف', "au.block_list_id || ':' || au.user_id", 'text'],
      ['block_list_id', 'Block list ID', 'معرّف قائمة الحظر', 'au.block_list_id', 'text', { column: 'block_list_id', editable: true, required: true }],
      ['block_list', 'Block list', 'قائمة الحظر', 'b.name', 'text'],
      ['user_id', 'User ID', 'معرّف المستخدم', 'au.user_id', 'text', { column: 'user_id', editable: true, required: true }],
      ['username', 'Username', 'اسم المستخدم', 'u.username', 'text'],
      ['full_name', 'User', 'المستخدم', 'u.full_name', 'text'],
    ],
  }),
  compensatory_requests: table({
    key: 'compensatory_requests', label: 'Compensatory requests', labelAr: 'طلبات الإجازات التعويضية', group: 'leave', entity: 'compensatory_request',
    writeTable: 'compensatory_requests', createMode: 'domain', updateMode: 'none', importable: false, exportable: true, scopeExpr: 'e.id',
    from: `FROM compensatory_requests cr JOIN employees e ON e.id = cr.employee_id
      LEFT JOIN users u ON u.id = cr.leave_approver_user_id`,
    idExpr: 'cr.id', searchable: ['e.employee_number', "(e.first_name || ' ' || e.last_name)"],
    defaultSort: { field: 'created_at', dir: 'desc' },
    listFields: ['employee_number', 'employee_name', 'worked_on_date', 'leave_days', 'reason', 'status'],
    groupBy: ['status'],
    fields: [
      ['id', 'ID', 'المعرّف', 'cr.id', 'text'],
      ['employee_id', 'Employee ID', 'معرّف الموظف', 'cr.employee_id', 'text', { input: true, required: true }],
      ['employee_number', 'Employee', 'رقم الموظف', 'e.employee_number', 'code'],
      ['employee_name', 'Name', 'الاسم', "(e.first_name || ' ' || e.last_name)", 'text'],
      ['worked_on_date', 'Worked on', 'تاريخ العمل', 'cr.worked_on_date', 'date', { input: true, required: true }],
      ['leave_days', 'Leave days', 'أيام التعويض', 'cr.leave_days', 'number', { input: true, required: true }],
      ['reason', 'Reason', 'السبب', 'cr.reason', 'textarea', { input: true, required: true }],
      ['leave_approver_user_id', 'Approver ID', 'معرّف المعتمد', "coalesce(cr.leave_approver_user_id, '')", 'text'],
      ['status', 'Status', 'الحالة', 'cr.status', 'select', { options: REQUEST_STATUS }],
      ['allocation_id', 'Allocation ID', 'معرّف التخصيص', "coalesce(cr.allocation_id, '')", 'text'],
      ['decided_at', 'Decided at', 'تاريخ القرار', "coalesce(cr.decided_at, '')", 'datetime'],
      ['docstatus', 'Docstatus', 'حالة المستند', 'cr.docstatus', 'number'],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'cr.created_at', 'datetime'],
    ],
  }),

  // ---------- System ----------
  users: table({
    key: 'users', label: 'Users', labelAr: 'المستخدمون', group: 'system', entity: 'user',
    writeTable: 'users', hasTimestamps: true, createMode: 'domain', importable: true, exportable: true,
    from: 'FROM users u', idExpr: 'u.id', searchable: ['u.username', 'u.full_name', 'u.email'],
    defaultSort: { field: 'username', dir: 'asc' },
    listFields: ['username', 'full_name', 'email', 'role', 'is_active', 'must_change_password', 'last_login_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'u.id', 'text'],
      ['username', 'Username', 'اسم المستخدم', 'u.username', 'text', { column: 'username', editable: true, required: true }],
      ['full_name', 'Full name', 'الاسم الكامل', 'u.full_name', 'text', { column: 'full_name', editable: true, required: true }],
      ['email', 'Email', 'البريد الإلكتروني', "coalesce(u.email, '')", 'text', { column: 'email', editable: true }],
      ['role', 'Role', 'الدور', 'u.role', 'select', { column: 'role', editable: true, required: true, options: ROLES }],
      ['password', 'Temporary password', 'كلمة مرور مؤقتة', "''", 'text', { input: true, required: true }],
      ['is_active', 'Active', 'نشط', 'u.is_active', 'bool', { column: 'is_active', editable: true, options: YES_NO, default: true }],
      ['must_change_password', 'Must change password', 'يجب تغيير كلمة المرور', 'u.must_change_password', 'bool', { column: 'must_change_password', editable: true, options: YES_NO }],
      ['failed_logins', 'Failed logins', 'محاولات فاشلة', 'u.failed_logins', 'number'],
      ['locked_until', 'Locked until', 'مقفل حتى', "coalesce(u.locked_until, '')", 'datetime'],
      ['last_login_at', 'Last login', 'آخر دخول', "coalesce(u.last_login_at, '')", 'datetime'],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'u.created_at', 'datetime'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 'u.updated_at', 'datetime'],
    ],
  }),
  notifications: table({
    key: 'notifications', label: 'Notifications', labelAr: 'الإشعارات', group: 'system', entity: 'notification',
    writeTable: 'notifications', userScopeExpr: 'n.user_id', exportable: true,
    from: 'FROM notifications n JOIN users u ON u.id = n.user_id',
    idExpr: 'n.id', searchable: ['n.title', 'n.message', 'u.username'],
    defaultSort: { field: 'created_at', dir: 'desc' },
    listFields: ['created_at', 'title', 'message', 'kind', 'username', 'read_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'n.id', 'text'],
      ['user_id', 'User ID', 'معرّف المستخدم', 'n.user_id', 'text', { column: 'user_id', editable: true, required: true }],
      ['username', 'User', 'المستخدم', 'u.username', 'text'],
      ['title', 'Title', 'العنوان', 'n.title', 'text', { column: 'title', editable: true, required: true }],
      ['message', 'Message', 'الرسالة', 'n.message', 'textarea', { column: 'message', editable: true, required: true }],
      ['kind', 'Kind', 'النوع', 'n.kind', 'select', { column: 'kind', editable: true, required: true, options: NOTIFICATION_KINDS, extensible: true, default: 'info' }],
      ['link', 'Link', 'الرابط', "coalesce(n.link, '')", 'text', { column: 'link', editable: true }],
      ['read_at', 'Read at', 'تاريخ القراءة', "coalesce(n.read_at, '')", 'datetime', { column: 'read_at', editable: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'n.created_at', 'datetime'],
    ],
  }),
  audit_log: table({
    key: 'audit_log', label: 'Audit log', labelAr: 'سجل التدقيق', group: 'system', entity: 'audit_log',
    immutable: true, readOnly: true, exportable: true,
    from: 'FROM audit_log a', idExpr: 'a.id', searchable: ['a.username', 'a.action', 'a.entity', 'a.entity_id'],
    defaultSort: { field: 'occurred_at', dir: 'desc' },
    listFields: ['occurred_at', 'username', 'action', 'entity', 'entity_id'],
    groupBy: ['action', 'entity'],
    fields: [
      ['id', 'ID', 'المعرّف', 'a.id', 'text'],
      ['occurred_at', 'When', 'الوقت', 'a.occurred_at', 'datetime'],
      ['user_id', 'User ID', 'معرّف المستخدم', "coalesce(a.user_id, '')", 'text'],
      ['username', 'User', 'المستخدم', "coalesce(a.username, 'system')", 'text'],
      ['action', 'Action', 'الإجراء', 'a.action', 'code'],
      ['entity', 'Entity', 'الكيان', 'a.entity', 'code'],
      ['entity_id', 'Entity ID', 'معرّف الكيان', 'a.entity_id', 'text'],
      ['before_json', 'Before', 'قبل', "coalesce(a.before_json, '')", 'json'],
      ['after_json', 'After', 'بعد', "coalesce(a.after_json, '')", 'json'],
      ['changes_json', 'Changes', 'التغييرات', "coalesce(a.changes_json, '')", 'json'],
    ],
  }),
  comments: table({
    key: 'comments', label: 'Comments', labelAr: 'التعليقات', group: 'system', entity: 'audit_log',
    writeTable: 'comments', importable: false, exportable: true,
    from: 'FROM comments c LEFT JOIN users u ON u.id = c.user_id',
    idExpr: 'c.id', searchable: ['c.content', 'c.entity', 'u.username'],
    defaultSort: { field: 'created_at', dir: 'desc' },
    listFields: ['created_at', 'entity', 'entity_id', 'username', 'content'],
    fields: [
      ['id', 'ID', 'المعرّف', 'c.id', 'text'],
      ['entity', 'Entity', 'الكيان', 'c.entity', 'select', { column: 'entity', editable: true, required: true, options: ENTITY_OPTIONS, extensible: true }],
      ['entity_id', 'Entity ID', 'معرّف الكيان', 'c.entity_id', 'text', { column: 'entity_id', editable: true, required: true }],
      ['user_id', 'User ID', 'معرّف المستخدم', "coalesce(c.user_id, '')", 'text', { column: 'user_id', editable: true }],
      ['username', 'User', 'المستخدم', "coalesce(u.username, 'system')", 'text'],
      ['content', 'Comment', 'التعليق', 'c.content', 'textarea', { column: 'content', editable: true, required: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'c.created_at', 'datetime'],
    ],
  }),
  saved_filters: table({
    key: 'saved_filters', label: 'Saved filters', labelAr: 'الفلاتر المحفوظة', group: 'system', entity: 'settings',
    writeTable: 'saved_filters', importable: false, exportable: true,
    from: 'FROM saved_filters f LEFT JOIN users u ON u.id = f.user_id',
    idExpr: 'f.id', searchable: ['f.name', 'f.entity', 'u.username'],
    defaultSort: { field: 'created_at', dir: 'desc' },
    listFields: ['name', 'entity', 'username', 'filter_json', 'created_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 'f.id', 'text'],
      ['user_id', 'User ID', 'معرّف المستخدم', 'f.user_id', 'text', { column: 'user_id', editable: true, required: true }],
      ['username', 'User', 'المستخدم', "coalesce(u.username, '')", 'text'],
      ['entity', 'Entity', 'الكيان', 'f.entity', 'select', { column: 'entity', editable: true, required: true, options: ENTITY_OPTIONS, extensible: true }],
      ['name', 'Name', 'الاسم', 'f.name', 'text', { column: 'name', editable: true, required: true }],
      ['filter_json', 'Filter (JSON)', 'الفلتر (JSON)', 'f.filter_json', 'json', { column: 'filter_json', editable: true, required: true }],
      ['created_at', 'Created at', 'تاريخ الإنشاء', 'f.created_at', 'datetime'],
    ],
  }),
  number_series: table({
    key: 'number_series', label: 'Number series', labelAr: 'سلاسل الترقيم', group: 'system', entity: 'settings',
    idColumn: 'name', readOnly: true, exportable: true,
    from: 'FROM number_series n', idExpr: 'n.name', searchable: ['n.name'],
    defaultSort: { field: 'name', dir: 'asc' },
    listFields: ['name', 'current_value'],
    fields: [
      ['id', 'ID', 'المعرّف', 'n.name', 'text'],
      ['name', 'Series', 'السلسلة', 'n.name', 'code'],
      ['current_value', 'Current value', 'القيمة الحالية', 'n.current_value', 'number'],
    ],
  }),
  settings: table({
    key: 'settings', label: 'Settings', labelAr: 'الإعدادات', group: 'system', entity: 'settings',
    idColumn: 'key', readOnly: true, exportable: true,
    from: 'FROM settings s', idExpr: 's.key', searchable: ['s.key'],
    defaultSort: { field: 'key', dir: 'asc' },
    listFields: ['key', 'value_json', 'updated_at'],
    fields: [
      ['id', 'ID', 'المعرّف', 's.key', 'text'],
      ['key', 'Key', 'المفتاح', 's.key', 'code'],
      ['value_json', 'Value (JSON)', 'القيمة (JSON)', 's.value_json', 'json'],
      ['updated_at', 'Updated at', 'تاريخ التحديث', 's.updated_at', 'datetime'],
    ],
  }),
};

export const TABLE_KEYS = Object.keys(TABLE_REGISTRY);

export function getTable(key: string): TableDef {
  const def = TABLE_REGISTRY[key];
  if (!def) throw new Error(`Unknown table: ${key}`);
  return def;
}

/** Fields with a DB column mapping and editable = true (the writable form fields). */
export function editableFields(def: TableDef): TableField[] {
  return Object.values(def.fields).filter((f) => f.column && f.editable);
}

/** Fields accepted on create: writable DB columns, plus domain-service input fields. */
export function createInputFields(def: TableDef): TableField[] {
  return Object.values(def.fields).filter((f) => (f.column && f.editable) || f.input);
}

/** Bilingual label lookup for a table or field. */
export function tableLabel(key: string, locale: 'en' | 'ar'): string {
  const def = TABLE_REGISTRY[key];
  return def ? (locale === 'ar' ? def.labelAr : def.label) : key;
}

export function fieldLabel(table: string, fieldKey: string, locale: 'en' | 'ar'): string {
  const f = TABLE_REGISTRY[table]?.fields[fieldKey];
  return f ? (locale === 'ar' ? f.labelAr : f.label) : fieldKey;
}

/** Complete Arabic label map for export headers and translated option values. */
export function arabicLabels(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const def of Object.values(TABLE_REGISTRY)) {
    out[def.label] = def.labelAr;
    for (const f of Object.values(def.fields)) {
      out[f.label] = f.labelAr;
      for (const o of f.options ?? []) out[o.label] = o.labelAr;
    }
  }
  out['No.'] = 'رقم';
  out['Total rows'] = 'إجمالي الصفوف';
  out['Total'] = 'الإجمالي';
  out['Row'] = 'صف';
  out['Table'] = 'الجدول';
  out['Rows'] = 'الصفوف';
  return out;
}
