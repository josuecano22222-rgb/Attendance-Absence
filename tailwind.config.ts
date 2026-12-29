import type { Config } from 'tailwindcss';

export default {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        surface: 'var(--c-surface)',
        panel: 'var(--c-panel)',
        border: 'var(--c-border)',
        ink: 'var(--c-text)',
        muted: 'var(--c-muted)',
        brand: { DEFAULT: 'var(--c-brand)', strong: 'var(--c-brand-strong)', soft: 'var(--c-brand-soft)' },
        success: { DEFAULT: 'var(--c-success)', soft: 'var(--c-success-soft)' },
        warning: { DEFAULT: 'var(--c-warning)', soft: 'var(--c-warning-soft)' },
        danger: { DEFAULT: 'var(--c-danger)', soft: 'var(--c-danger-soft)' },
        sidebar: { DEFAULT: 'var(--c-sidebar)', text: 'var(--c-sidebar-text)' },
      },
      borderRadius: { md: 'var(--r-md)' },
    },
  },
  plugins: [],
} satisfies Config;
