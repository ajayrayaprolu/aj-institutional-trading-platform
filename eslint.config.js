//============================================
// File : C:\\AI-Institutional\\eslint.config.js
//============================================

import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores([
    'dist/**',
    '**/dist/**',
    'node_modules/**',
    '**/node_modules/**',
	'**/src/indicators/Openalgo/**',
	

    // Deployment / maintenance scripts and archived script snapshots.
    // These are intentionally excluded; src/ and server/ remain linted.
    'scripts/**',
    '**/scripts/**',

    // PM2 process definition (CommonJS runtime configuration).
    'ecosystem.config.cjs',
    '**/ecosystem.config.cjs',

    // Backups and archived patch copies.
    '.backups/**',
    '**/.backups/**',
    'backups/**',
    '**/backups/**',

    // Generated and temporary files.
    'coverage/**',
    '**/coverage/**',
    '.vite/**',
    '**/*.bak',
    '**/*.backup',
  ]),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
])
