// ESLint configuration for the Angular frontend (run with: npm run lint)
// @ts-check
const eslint = require('@eslint/js');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');

module.exports = tseslint.config(
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,            // general JavaScript mistakes
      ...tseslint.configs.recommended,       // TypeScript mistakes
      ...angular.configs.tsRecommended,      // Angular best practices
    ],
    processor: angular.processInlineTemplates,   // also check the inline HTML templates
    rules: {
      '@angular-eslint/component-selector': 'off',   // our selectors are short names like "risk-pill"
      '@angular-eslint/prefer-inject': 'error',
    },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {
      '@angular-eslint/template/label-has-associated-control': 'off',  // labels wrap their inputs
      '@angular-eslint/template/click-events-have-key-events': 'off',
      '@angular-eslint/template/interactive-supports-focus': 'off',
    },
  },
  { ignores: ['dist/', '.angular/', 'node_modules/'] },
);
