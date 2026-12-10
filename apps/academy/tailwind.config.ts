import type { Config } from 'tailwindcss';

const withVar = (name: string) => `hsl(var(--${name}))`;

const config: Config = {
  darkMode: 'class',
  // Nothing toggles .dark yet, so without this Tailwind purges the .dark token block
  safelist: ['dark'],
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: { '2xl': '1400px' },
    },
    extend: {
      colors: {
        border: withVar('border'),
        input: withVar('input'),
        ring: withVar('ring'),
        background: withVar('background'),
        foreground: withVar('foreground'),
        surface: withVar('surface'),
        primary: {
          DEFAULT: withVar('primary'),
          foreground: withVar('primary-foreground'),
          muted: withVar('primary-muted'),
        },
        secondary: {
          DEFAULT: withVar('secondary'),
          foreground: withVar('secondary-foreground'),
        },
        destructive: {
          DEFAULT: withVar('destructive'),
          foreground: withVar('destructive-foreground'),
          muted: withVar('destructive-muted'),
        },
        success: {
          DEFAULT: withVar('success'),
          foreground: withVar('success-foreground'),
          muted: withVar('success-muted'),
        },
        warning: {
          DEFAULT: withVar('warning'),
          foreground: withVar('warning-foreground'),
          muted: withVar('warning-muted'),
        },
        info: {
          DEFAULT: withVar('info'),
          foreground: withVar('info-foreground'),
          muted: withVar('info-muted'),
        },
        muted: {
          DEFAULT: withVar('muted'),
          foreground: withVar('muted-foreground'),
        },
        accent: {
          DEFAULT: withVar('accent'),
          foreground: withVar('accent-foreground'),
        },
        card: {
          DEFAULT: withVar('card'),
          foreground: withVar('card-foreground'),
        },
        popover: {
          DEFAULT: withVar('popover'),
          foreground: withVar('popover-foreground'),
        },
        sidebar: {
          DEFAULT: withVar('sidebar'),
          foreground: withVar('sidebar-foreground'),
          muted: withVar('sidebar-muted'),
          accent: withVar('sidebar-accent'),
          active: withVar('sidebar-active'),
          border: withVar('sidebar-border'),
        },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
        sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
        md: '0 4px 12px 0 rgb(0 0 0 / 0.05)',
        lg: '0 8px 24px 0 rgb(0 0 0 / 0.06)',
      },
      transitionTimingFunction: {
        DEFAULT: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'slide-in-left': {
          from: { transform: 'translateX(-100%)' },
          to: { transform: 'translateX(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        // The bar at the top of the screen while a page is being fetched: quick at first, then
        // slowing, and never quite arriving until the page does.
        'nav-progress': {
          '0%': { width: '0%' },
          '15%': { width: '40%' },
          '50%': { width: '75%' },
          '100%': { width: '94%' },
        },
      },
      animation: {
        'fade-in': 'fade-in 160ms cubic-bezier(0.22, 1, 0.36, 1)',
        'slide-in-left': 'slide-in-left 300ms cubic-bezier(0.22, 1, 0.36, 1)',
        shimmer: 'shimmer 1.6s infinite',
        'nav-progress': 'nav-progress 12s ease-out forwards',
      },
    },
  },
  // Loaded the way Tailwind's own guide loads a plugin; changing it would change how the styles are built.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  plugins: [require('tailwindcss-animate')],
};

export default config;
