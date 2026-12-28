// ESLint flat config for the analyzr workspace. ESLint looks it up from the
// linted file's directory upwards, so `eslint .` inside any package uses it.
// TypeScript files are linted type-aware through the TypeScript project
// service (each file's nearest tsconfig.json).
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Packages whose values only the lazy value chain chunk of the web app may import. */
const CHAIN_CHUNK_PACKAGES = [
  '@miragon/value-chain-renderer',
  '@miragon/value-chain-schema-model',
  '@miragon/modeler-diagram-js',
  'diagram-js',
  'zod',
];
const CHAIN_CHUNK_MESSAGE =
  'Only the lazy chain chunk (src/components/value-chain/canvas/) may import the value chain renderer, schema-model, modeler-diagram-js, diagram-js or zod (M4 §5); diagram-js also the lazy canvas chunk of the process network (src/components/network/canvas/, M5 §5).';

/** Packages whose values only the lazy canvas chunk of the process network may import. */
const NETWORK_CHUNK_PACKAGES = ['elkjs'];
const NETWORK_CHUNK_MESSAGE =
  'Only the lazy canvas chunk of the process network (src/components/network/canvas/) may import elkjs, through elk-api and the worker asset (M5 §5).';
/** The process network's canvas boundary (M5 §4.1): no value of canvas/ outside it. */
const NETWORK_CANVAS_MESSAGE =
  'Outside src/components/network/canvas/ the process network canvas is known by its types (network-canvas-types.ts), the free canvas (free-canvas.ts) and the lazy import of canvas/network-canvas.tsx only (M5 §4.1).';

/**
 * The web imports types from the contracts, never their zod schemas; the
 * runtime imports are the zod-free `@analyzr/contracts/paths` (M6 S1),
 * `@analyzr/contracts/open-question-labels` (M6 S4), for answers (M6
 * S5a) `@analyzr/contracts/open-question-csv` and
 * `@analyzr/contracts/personal-data`, for model amendments (M6 S5c-2)
 * `@analyzr/contracts/amendment-labels`, for the „Vorschau“'s batches (M6
 * S2b follow-up) `@analyzr/contracts/impact-merge`, and for a dropped
 * bundle's manifest (UX8) `@analyzr/contracts/import-manifest`, the one with
 * zod, loaded with a dynamic import, and for the process network's map (M5
 * S2, imported from S4 on) `@analyzr/contracts/network-layout` (all but
 * `paths` and `impact-merge` in lazy chunks only, which the bundle guard
 * checks, `network-layout` from S4 on, M5 §9 "S2 as delivered" D11: the map's
 * page and its canvas chunk).
 * `paths` entries match the bare specifier only, so a pattern restricts
 * every other subpath.
 */
const CONTRACTS_MESSAGE =
  'Import types from @analyzr/client; constants live in src/lib/limits.ts; the file rule comes from @analyzr/contracts/paths, the open-question labels from @analyzr/contracts/open-question-labels, the answer sheet reader from @analyzr/contracts/open-question-csv, the personal-data check from @analyzr/contracts/personal-data, the amendment labels from @analyzr/contracts/amendment-labels, the merge of the preview batches from @analyzr/contracts/impact-merge, the schema of a bundle manifest from @analyzr/contracts/import-manifest (a dynamic import), the layout of the process network from @analyzr/contracts/network-layout (the lazy chunks of the map).';
const CONTRACTS_RESTRICTION = {
  paths: [{ name: '@analyzr/contracts', message: CONTRACTS_MESSAGE, allowTypeImports: true }],
  patterns: [
    {
      group: [
        '@analyzr/contracts/*',
        '!@analyzr/contracts/paths',
        '!@analyzr/contracts/open-question-labels',
        '!@analyzr/contracts/open-question-csv',
        '!@analyzr/contracts/personal-data',
        '!@analyzr/contracts/amendment-labels',
        '!@analyzr/contracts/impact-merge',
        '!@analyzr/contracts/import-manifest',
        '!@analyzr/contracts/network-layout',
      ],
      message: CONTRACTS_MESSAGE,
      allowTypeImports: true,
    },
  ],
};

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/coverage/',
    '.claude/',
    '.playwright-mcp/',
    // generated
    'packages/client/src/generated/',
    'apps/server/drizzle/',
    'eval/corpus/',
    // deliberate violations and inputs for tests
    '**/test/fixtures/',
  ]),

  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
    rules: {
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },

  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      eqeqeq: ['error', 'smart'],
      'no-console': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite'] },
          ],
        },
      ],
    },
  },

  {
    files: ['apps/web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest'], reactRefresh.configs.vite],
    languageOptions: { globals: globals.browser },
  },
  {
    // The bundle gets types from the contracts, never their zod schemas: use
    // the generated @analyzr/client types (constants are mirrored in src/lib/limits.ts);
    // the zod-free @analyzr/contracts/paths (M6 S1), …/open-question-labels (M6 S4),
    // …/open-question-csv and …/personal-data (M6 S5a), …/amendment-labels (M6 S5c-2),
    // …/impact-merge (M6 S2b follow-up), …/network-layout (M5, the lazy chunks of the map:
    // its page and its canvas) and …/import-manifest (UX8, a dynamic import) are the runtime
    // imports.
    // The value chain renderer, schema-model (with zod), modeler-diagram-js and
    // diagram-js belong to the lazy chain chunk only (M4 §5): values from them are
    // allowed in src/components/value-chain/canvas/** alone (override below). elkjs
    // belongs to the process network's lazy canvas chunk, which shares diagram-js with
    // the chain (M5 §5): src/components/network/canvas/** (override below), and no
    // module outside that folder imports a value from it (M5 §4.1).
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...CONTRACTS_RESTRICTION.paths,
            ...CHAIN_CHUNK_PACKAGES.map((name) => ({
              name,
              message: CHAIN_CHUNK_MESSAGE,
              allowTypeImports: true,
            })),
            ...NETWORK_CHUNK_PACKAGES.map((name) => ({
              name,
              message: NETWORK_CHUNK_MESSAGE,
              allowTypeImports: true,
            })),
          ],
          patterns: [
            ...CONTRACTS_RESTRICTION.patterns,
            {
              group: [
                'diagram-js/*',
                '@miragon/value-chain-renderer/*',
                '@miragon/modeler-diagram-js/*',
              ],
              message: CHAIN_CHUNK_MESSAGE,
              allowTypeImports: true,
            },
            { group: ['elkjs/*'], message: NETWORK_CHUNK_MESSAGE, allowTypeImports: true },
            // a static import; the page's `lazy(() => import(…))` is not one
            {
              group: ['**/network/canvas/*'],
              message: NETWORK_CANVAS_MESSAGE,
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    // The lazy chain chunk: renderer, schema-model, modeler-diagram-js, diagram-js and zod are
    // its own; elkjs is the map's canvas chunk's alone.
    files: ['apps/web/src/components/value-chain/canvas/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...CONTRACTS_RESTRICTION.paths,
            ...NETWORK_CHUNK_PACKAGES.map((name) => ({
              name,
              message: NETWORK_CHUNK_MESSAGE,
              allowTypeImports: true,
            })),
          ],
          patterns: [
            ...CONTRACTS_RESTRICTION.patterns,
            { group: ['elkjs/*'], message: NETWORK_CHUNK_MESSAGE, allowTypeImports: true },
          ],
        },
      ],
    },
  },
  {
    // The process network's lazy canvas chunk: diagram-js (shared with the chain) and elkjs
    // are its own; the chain's renderer, schema-model, modeler-diagram-js and zod are not.
    files: ['apps/web/src/components/network/canvas/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            ...CONTRACTS_RESTRICTION.paths,
            ...CHAIN_CHUNK_PACKAGES.filter((name) => name !== 'diagram-js').map((name) => ({
              name,
              message: CHAIN_CHUNK_MESSAGE,
              allowTypeImports: true,
            })),
          ],
          patterns: [
            ...CONTRACTS_RESTRICTION.patterns,
            {
              group: ['@miragon/value-chain-renderer/*', '@miragon/modeler-diagram-js/*'],
              message: CHAIN_CHUNK_MESSAGE,
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    // shadcn components export their variants; TanStack route modules export
    // route objects next to their page components (full reload on change).
    files: ['apps/web/src/components/ui/**/*.tsx', 'apps/web/src/routes/**/*.tsx'],
    rules: { 'react-refresh/only-export-components': 'off' },
  },
);
