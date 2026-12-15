// Expo flat ESLint config (SDK 58).
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

// Plain-object globals (the `globals` package is not installed; no new deps).
const nodeGlobals = {
  require: "readonly",
  module: "readonly",
  exports: "readonly",
  process: "readonly",
  Buffer: "readonly",
  __dirname: "readonly",
  __filename: "readonly",
  global: "readonly",
  setTimeout: "readonly",
  clearTimeout: "readonly",
  setInterval: "readonly",
  clearInterval: "readonly",
  console: "readonly",
  URL: "readonly",
  TextEncoder: "readonly",
  TextDecoder: "readonly",
};

const jestGlobals = {
  describe: "readonly",
  it: "readonly",
  test: "readonly",
  expect: "readonly",
  beforeEach: "readonly",
  afterEach: "readonly",
  beforeAll: "readonly",
  afterAll: "readonly",
  jest: "readonly",
};

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", ".expo/*", "modules/*/ios/*", "modules/*/android/*"] },
  {
    // Tests run under Jest/Node, not the RN runtime: declare Jest + Node
    // globals so plain-JS suites (e.g. plugins/__tests__/*.test.js, where
    // no-undef is on) do not error on describe/it/expect/require.
    files: ["**/__tests__/**", "**/*.test.*"],
    languageOptions: {
      globals: { ...nodeGlobals, ...jestGlobals },
    },
  },
  {
    // Config and Expo config-plugin files run in Node (CommonJS), so they
    // get Node globals (e.g. __dirname in jest.config.js, require/module
    // in plugins/**/*.js).
    files: [
      "jest.config.js",
      "babel.config.js",
      "eslint.config.js",
      "plugins/**/*.js",
      "app.config.ts",
    ],
    languageOptions: {
      globals: { ...nodeGlobals },
    },
  },
  {
    // `_`-prefixed names are intentionally unused (e.g. compile-time type
    // drift guards like `_EngineEventsMatch` in src/ai/engine.ts, which
    // must stay declared to fail compilation on contract drift). Scoped
    // to TS/TSX: the @typescript-eslint plugin is not registered for
    // plain JS files. Options otherwise mirror eslint-config-expo.
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          vars: "all",
          args: "none",
          ignoreRestSiblings: true,
          caughtErrors: "all",
          varsIgnorePattern: "^_",
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // i18next's default instance is the correct API here: `i18n.use(...)`,
    // `i18n.changeLanguage(...)`, `i18n.t(...)` on the shared instance
    // (and, in the test, on the instance re-exported from src/i18n) are
    // intentional, not a mistaken named import. The named exports the
    // rule suggests belong to a different (uninitialized) binding.
    files: ["src/i18n/**", "src/__tests__/i18n.test.ts"],
    rules: {
      "import/no-named-as-default-member": "off",
    },
  },
]);
