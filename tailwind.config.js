/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        charcoal: '#1C1C1C',
        surface: '#262626',
        surfaceHover: '#2F2F2F',
        line: '#333333',
        golden: '#F5B700',
        cream: '#FFF8E6',
        creamMuted: '#D6CEB8',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
