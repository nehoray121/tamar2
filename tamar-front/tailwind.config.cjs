const defaultTheme = require('tailwindcss/defaultTheme');

module.exports = {
  content: ['./index.html', './src/**/*.{js,jsx}', '!./src/**/__tests__/**'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Assistant', ...defaultTheme.fontFamily.sans]
      }
    }
  },
  plugins: []
};
