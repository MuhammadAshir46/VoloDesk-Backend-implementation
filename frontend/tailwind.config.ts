import type { Config } from 'tailwindcss';
import defaultTheme from 'tailwindcss/defaultTheme';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: 'var(--v-primary)',
          hover: 'var(--v-primary-hover)',
          soft: 'var(--v-primary-soft)',
        },
        coral: 'var(--v-coral)',
        canvas: 'var(--v-canvas)',
        white: 'var(--v-white)',
        surface: 'var(--v-surface)',
        border: 'var(--v-border)',
        muted: 'var(--v-muted)',
        text: 'var(--v-text)',
        success: 'var(--v-success)',
        warning: 'var(--v-warning)',
        danger: 'var(--v-danger)',
        info: 'var(--v-info)',
      },
      fontFamily: {
        sans: ['Inter', ...defaultTheme.fontFamily.sans],
      },
      borderRadius: {
        card: '12px',
        dialog: '14px',
        input: '8px',
        button: '8px',
      },
    },
  },
  plugins: [],
};

export default config;
