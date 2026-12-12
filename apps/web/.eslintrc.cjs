module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'plugin:react-hooks/recommended'],
  ignorePatterns: ['dist', '.eslintrc.cjs'],
  parser: '@typescript-eslint/parser',
  plugins: ['react-refresh'],
  rules: {
    // The codebase uses `any` for loosely typed API responses on purpose.
    '@typescript-eslint/no-explicit-any': 'off',
    // A development-only hot-reload hint; several files export helpers next to components.
    'react-refresh/only-export-components': 'off',
  },
}
