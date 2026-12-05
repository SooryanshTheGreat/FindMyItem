/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Plus Jakarta Sans', 'system-ui', 'sans-serif'],
        display: ['Fraunces', 'Georgia', 'serif'],
      },
      colors: {
        primary: {
          50: '#eef6f6',
          100: '#d6ebeb',
          200: '#aed7d8',
          300: '#7cbbc0',
          400: '#3d9a9e',
          500: '#1d787c',
          600: '#0f4c5c',
          700: '#0b3b47',
          800: '#092f39',
          900: '#07242c',
          950: '#04181e',
        },
        accent: {
          50: '#fdf4ee',
          100: '#fae4d5',
          400: '#e88a56',
          500: '#b85318',
          600: '#9a4313',
          700: '#7d350e',
        },
      },
    },
  },
  plugins: [],
}
