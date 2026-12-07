/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/pages/runtime/agent-lab/**/*.{ts,tsx}'],
  important: '.agent-lab-host',
  corePlugins: {
    preflight: false,
  },
  theme: {
    extend: {},
  },
  plugins: [],
};
