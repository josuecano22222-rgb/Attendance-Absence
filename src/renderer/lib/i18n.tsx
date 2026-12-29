import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Locale = 'en' | 'ar';

/** English is the source of truth. Arabic falls back to English for any key not yet translated. */
const AR: Record<string, string> = {
  'app.name': 'نظام إدارة الموظفين',
  'nav.home': 'الرئيسية',
  'nav.organization': 'الهيكل التنظيمي',
  'nav.departments': 'الأقسام',
  'nav.designations': 'المسميات الوظيفية',
  'nav.branches': 'الفروع',
  'nav.holidays': 'قوائم العطل',
  'nav.people': 'الموظفون',
  'nav.employees': 'الموظفون',
  'nav.import': 'الاستيراد',
  'nav.attendance': 'الحضور',
  'nav.leave': 'الإجازات',
  'nav.reports': 'التقارير',
  'nav.admin': 'الإدارة',
  'nav.users': 'المستخدمون',
  'nav.settings': 'الإعدادات',
  'nav.backup': 'النسخ الاحتياطي',
  'nav.audit': 'سجل التدقيق',
  'common.save': 'حفظ',
  'common.cancel': 'إلغاء',
  'common.create': 'إنشاء',
  'common.search': 'بحث',
  'common.loading': 'جارٍ التحميل…',
  'common.empty': 'لا توجد سجلات',
  'common.export': 'تصدير',
  'common.signOut': 'تسجيل الخروج',
  'common.previous': 'السابق',
  'common.next': 'التالي',
  'common.approve': 'موافقة',
  'common.reject': 'رفض',
  'common.submit': 'إرسال',
  'common.cancelRequest': 'إلغاء الطلب',
  'common.new': 'جديد',
  'common.close': 'إغلاق',
  'login.title': 'تسجيل الدخول',
  'login.username': 'اسم المستخدم',
  'login.password': 'كلمة المرور',
  'login.submit': 'دخول',
  'login.failed': 'اسم المستخدم أو كلمة المرور غير صحيحة',
  'people.view': 'طريقة العرض',
  'people.viewTable': 'جدول',
  'people.viewCards': 'بطاقات',
  'setup.title': 'إعداد النظام',
  'setup.intro': 'أنشئ حساب مدير النظام الأول. يملك هذا الحساب صلاحيات كاملة على جميع الوحدات.',
  'setup.fullName': 'الاسم الكامل',
  'setup.username': 'اسم المستخدم',
  'setup.email': 'البريد الإلكتروني (اختياري)',
  'setup.password': 'كلمة المرور',
  'setup.confirm': 'تأكيد كلمة المرور',
  'setup.rules': 'متطلبات كلمة المرور',
  'setup.ruleLength': '12 حرفًا على الأقل',
  'setup.ruleMix': 'حرف ورقم على الأقل',
  'setup.ruleNotUser': 'ألا تطابق اسم المستخدم',
  'setup.ruleMatch': 'تطابق التأكيد',
  'setup.warning': 'لا يوجد استرداد عبر البريد في هذا التطبيق المكتبي. احفظ كلمة المرور في مكان آمن.',
  'setup.submit': 'إنشاء الحساب والدخول',
  'setup.busy': 'جارٍ الإنشاء…',
  'palette.placeholder': 'ابحث عن موظف أو صفحة…',
  'palette.hint': 'Ctrl+K للبحث السريع',
  'home.title': 'الرئيسية',
  'home.activeEmployees': 'الموظفون النشطون',
  'home.presentToday': 'الحاضرون اليوم',
  'home.absentToday': 'الغائبون اليوم',
  'home.onLeaveToday': 'في إجازة اليوم',
  'home.pendingLeave': 'طلبات إجازة معلقة',
  'home.approvals': 'طلبات بانتظار قرارك',
  'home.notifications': 'الإشعارات',
  'home.trend': 'الحضور خلال 30 يومًا',
};

const EN: Record<string, string> = {
  'app.name': 'Employee Management System',
  'nav.home': 'Home', 'nav.organization': 'Organization', 'nav.departments': 'Departments', 'nav.designations': 'Designations',
  'nav.branches': 'Branches', 'nav.holidays': 'Holiday lists', 'nav.people': 'People', 'nav.employees': 'Employees', 'nav.import': 'Import',
  'nav.attendance': 'Attendance', 'nav.leave': 'Leave', 'nav.reports': 'Reports', 'nav.admin': 'Administration', 'nav.users': 'Users',
  'nav.settings': 'Settings', 'nav.backup': 'Backup', 'nav.audit': 'Audit log',
  'common.save': 'Save', 'common.cancel': 'Cancel', 'common.create': 'Create', 'common.search': 'Search', 'common.loading': 'Loading…',
  'common.empty': 'No records', 'common.export': 'Export', 'common.signOut': 'Sign out', 'common.previous': 'Previous', 'common.next': 'Next',
  'common.approve': 'Approve', 'common.reject': 'Reject', 'common.submit': 'Submit', 'common.cancelRequest': 'Cancel request',
  'common.new': 'New', 'common.close': 'Close',
  'login.title': 'Sign in', 'login.username': 'Username', 'login.password': 'Password', 'login.submit': 'Sign in',
  'login.failed': 'Invalid username or password',
  'people.view': 'View', 'people.viewTable': 'Table', 'people.viewCards': 'Cards',
  'setup.title': 'Set up the system', 'setup.intro': 'Create the first administrator account. It has full access to every module.',
  'setup.fullName': 'Full name', 'setup.username': 'Username', 'setup.email': 'Email (optional)',
  'setup.password': 'Password', 'setup.confirm': 'Confirm password', 'setup.rules': 'Password requirements',
  'setup.ruleLength': 'At least 12 characters', 'setup.ruleMix': 'At least one letter and one digit',
  'setup.ruleNotUser': 'Not the same as the username', 'setup.ruleMatch': 'Matches the confirmation',
  'setup.warning': 'This desktop app has no email recovery. Store the password somewhere safe.',
  'setup.submit': 'Create account and sign in', 'setup.busy': 'Creating…',
  'palette.placeholder': 'Search employees or pages…', 'palette.hint': 'Ctrl+K to search',
  'home.title': 'Home', 'home.activeEmployees': 'Active employees', 'home.presentToday': 'Present today', 'home.absentToday': 'Absent today',
  'home.onLeaveToday': 'On leave today', 'home.pendingLeave': 'Pending leave applications', 'home.approvals': 'Waiting for your decision',
  'home.notifications': 'Notifications', 'home.trend': 'Attendance, last 30 days',
  'lang.switch': 'عربي',
};

const ORG_EN: Record<string, string> = {
  'org.hierarchy': 'Reporting structure',
  'org.deptTree': 'Department tree',
  'org.newDept': 'New department',
  'org.createDept': 'Create department',
  'org.name': 'Name',
  'org.parentDept': 'Parent department',
  'org.isGroup': 'Group (can have sub-departments)',
  'org.deptCreated': 'Department created',
  'org.newDesignation': 'New designation',
  'org.designationCreated': 'Designation created',
  'org.create': 'Create',
  'org.newBranch': 'New branch',
  'org.branchCreated': 'Branch created',
  'org.holidayLists': 'Holiday lists',
  'org.weeklyOffs': 'Weekly offs',
  'org.none': 'none',
  'org.noHolidays': 'No holidays in this list.',
  'org.newList': 'New holiday list',
  'org.createList': 'Create list',
  'org.from': 'From',
  'org.to': 'To',
  'org.weeklyOffDays': 'Weekly off days',
  'org.weeklyOffsHint': 'Comma-separated, 0 = Sunday … 6 = Saturday. Example: 0,6',
  'org.listCreated': 'Holiday list created',
  'org.addHoliday': 'Add holiday',
  'org.holidayList': 'Holiday list',
  'org.date': 'Date',
  'org.description': 'Description',
  'org.holidayAdded': 'Holiday added',
  'org.group': 'Group',
  'org.employees': 'employees',
};

const ORG_AR: Record<string, string> = {
  'org.hierarchy': 'الهيكل الإداري',
  'org.deptTree': 'شجرة الأقسام',
  'org.newDept': 'قسم جديد',
  'org.createDept': 'إنشاء قسم',
  'org.name': 'الاسم',
  'org.parentDept': 'القسم الأب',
  'org.isGroup': 'مجموعة (يمكن أن تحتوي على أقسام فرعية)',
  'org.deptCreated': 'تم إنشاء القسم',
  'org.newDesignation': 'مسمى وظيفي جديد',
  'org.designationCreated': 'تم إنشاء المسمى الوظيفي',
  'org.create': 'إنشاء',
  'org.newBranch': 'فرع جديد',
  'org.branchCreated': 'تم إنشاء الفرع',
  'org.holidayLists': 'قوائم العطل',
  'org.weeklyOffs': 'أيام الراحة الأسبوعية',
  'org.none': 'لا شيء',
  'org.noHolidays': 'لا توجد عطل في هذه القائمة.',
  'org.newList': 'قائمة عطل جديدة',
  'org.createList': 'إنشاء القائمة',
  'org.from': 'من',
  'org.to': 'إلى',
  'org.weeklyOffDays': 'أيام الراحة الأسبوعية',
  'org.weeklyOffsHint': 'مفصولة بفواصل، 0 = الأحد … 6 = السبت. مثال: 0,6',
  'org.listCreated': 'تم إنشاء قائمة العطل',
  'org.addHoliday': 'إضافة عطلة',
  'org.holidayList': 'قائمة العطل',
  'org.date': 'التاريخ',
  'org.description': 'الوصف',
  'org.holidayAdded': 'تمت إضافة العطلة',
  'org.group': 'مجموعة',
  'org.employees': 'موظف',
};

export const DICT: Record<Locale, Record<string, string>> = { en: { ...EN, ...ORG_EN }, ar: { ...AR, ...ORG_AR } };

interface I18nValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (l: Locale) => void;
  t: (key: string, fallback?: string) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => (localStorage.getItem('hrms.locale') === 'ar' ? 'ar' : 'en'));
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = useCallback((l: Locale) => {
    localStorage.setItem('hrms.locale', l);
    setLocaleState(l);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      locale,
      dir,
      setLocale,
      t: (key, fallback) => DICT[locale][key] ?? fallback ?? key,
    }),
    [locale, dir, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error('useI18n must be used inside I18nProvider');
  return v;
}
