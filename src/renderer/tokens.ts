/**
 * Design tokens. The values are also exposed as CSS custom properties in styles.css,
 * and Tailwind reads those variables, so a token changes in one place.
 */
export const tokens = {
  color: {
    surface: '#f8fafc',
    panel: '#ffffff',
    border: '#e2e8f0',
    text: '#0f172a',
    muted: '#64748b',
    brand: '#2563eb',
    brandStrong: '#1d4ed8',
    brandSoft: '#dbeafe',
    success: '#16a34a',
    successSoft: '#dcfce7',
    warning: '#d97706',
    warningSoft: '#fef3c7',
    danger: '#dc2626',
    dangerSoft: '#fee2e2',
    sidebar: '#0f172a',
    sidebarText: '#cbd5e1',
  },
  radius: { sm: '6px', md: '10px', lg: '14px' },
  space: { xs: '4px', sm: '8px', md: '16px', lg: '24px' },
  font: { sans: 'Inter, "Segoe UI", "Noto Sans Arabic", system-ui, sans-serif', size: { body: '14px', small: '12px', title: '20px' } },
  /** Status colors used in attendance and leave cells. */
  status: {
    present: '#16a34a',
    absent: '#dc2626',
    on_leave: '#2563eb',
    half_day: '#d97706',
    work_from_home: '#7c3aed',
  },
} as const;
