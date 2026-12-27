// The guest page's design tokens, as supplied with the design. Build with: npm run build:css
import forms from '@tailwindcss/forms';
import containerQueries from '@tailwindcss/container-queries';

const light = {
  primary: '#0B6945', 'on-primary': '#FFFFFF', 'primary-container': '#85D7AA', 'on-primary-container': '#002112',
  secondary: '#54606D', 'on-secondary': '#FFFFFF', 'secondary-container': '#E0E3E5', 'on-secondary-container': '#26323D',
  tertiary: '#30835C', 'on-tertiary': '#FFFFFF', 'tertiary-container': '#BFFFD9', 'on-tertiary-container': '#002112',
  error: '#BA1A1A', 'on-error': '#FFFFFF', 'error-container': '#FFDAD6', 'on-error-container': '#93000A',
  background: '#F8F9FB', 'on-background': '#191C1E',
  surface: '#F8F9FB', 'surface-dim': '#D8DADC', 'surface-bright': '#FFFFFF',
  'surface-container-lowest': '#FFFFFF', 'surface-container-low': '#F2F4F6', 'surface-container': '#ECEEF0', 'surface-container-high': '#E6E8EA', 'surface-container-highest': '#E0E3E5',
  'on-surface': '#191C1E', 'surface-variant': '#DAE5DC', 'on-surface-variant': '#3F4942', outline: '#6F7A72', 'outline-variant': '#C4C7C9',
  'inverse-surface': '#2D3133', 'inverse-on-surface': '#EFF1F3', 'inverse-primary': '#85D7AA',
};
const type = (size, lineHeight, letterSpacing, fontWeight) => [size, { lineHeight, letterSpacing, fontWeight }];

export default {
  content: ['./public/guest.html', './public/guest.js', './public/staff.html', './public/staff.js'],
  darkMode: 'class',
  plugins: [forms, containerQueries],
  theme: {
    extend: {
      colors: {
        success: '#0B6945', 'on-success': '#FFFFFF', 'success-container': '#A1F4C5', 'on-success-container': '#002112',
        warning: '#9A5B00', 'on-warning': '#FFFFFF', 'warning-container': '#FFECD2', 'on-warning-container': '#4A2900',
        ...Object.fromEntries(Object.entries(light).map(([k, v]) => [`light-${k}`, v])),
      },
      borderRadius: { xs: '6px', sm: '8px', DEFAULT: '12px', md: '12px', lg: '20px', xl: '24px', full: '9999px' },
      spacing: { xs: '4px', sm: '8px', md: '12px', lg: '16px', xl: '24px', '2xl': '32px', '3xl': '48px' },
      fontFamily: {
        display: ['Playfair', 'serif'], headline: ['Playfair', 'serif'],
        title: ['Outfit', 'sans-serif'], body: ['Outfit', 'sans-serif'], label: ['Outfit', 'sans-serif'],
        mono: ['"Red Hat Mono"', 'monospace'],
      },
      fontSize: {
        'display-lg': type('44px', '50px', '-0.5px', '600'), 'display-lg-mobile': type('32px', '38px', '-0.25px', '600'),
        'headline-lg': type('34px', '40px', '-0.25px', '600'), 'headline-lg-mobile': type('26px', '32px', '0px', '600'),
        'headline-md': type('24px', '30px', '-0.2px', '600'),
        'title-lg': type('18px', '24px', '0px', '600'), 'title-md': type('16px', '22px', '0px', '600'),
        'body-lg': type('16px', '24px', '0px', '400'), 'body-md': type('14px', '20px', '0px', '400'),
        'label-lg': type('14px', '20px', '0.1px', '600'), 'label-md': type('12px', '16px', '0.25px', '600'), 'label-sm': type('12px', '14px', '0.3px', '500'),
        'mono-md': type('13px', '18px', '0px', '500'), 'mono-sm': type('12px', '16px', '0.2px', '500'),
      },
      transitionDuration: { 'state-change': '120ms', 'surface-enter': '220ms', 'surface-exit': '150ms' },
      transitionTimingFunction: { 'state-change': 'ease-out', 'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)', 'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)' },
    },
  },
};
