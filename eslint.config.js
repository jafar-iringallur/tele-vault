import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.wrangler/**',
      '**/coverage/**',
      'apps/android/android/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Spec rule: never log keys, plaintext names or decrypted content.
      'no-console': 'error',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.config.{js,ts}'],
    rules: { 'no-console': 'off' },
  },
);
