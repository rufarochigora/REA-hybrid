/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: { colors: { rea: { DEFAULT: '#0f766e', dark: '#115e59', accent: '#b45309' } } } },
  plugins: [],
};
