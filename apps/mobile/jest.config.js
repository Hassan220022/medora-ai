/**
 * Jest — pure-logic unit tests only; no device claims.
 *
 * Deliberately NOT the jest-expo preset: under pnpm, Expo SDK 58's winter
 * runtime fails inside Jest ("import a file outside of the scope of the
 * test code") before any test runs. These suites test services/policy/
 * contracts with Expo native modules mocked in setup.ts and react-native
 * mocked in reactNativeMock.ts, so a plain babel-jest transform is the
 * correct, honest harness. Real-device behavior is verified by the device
 * spike (evaluation/benchmarks), never by these tests.
 */
const path = require("path");
module.exports = {
  testEnvironment: "node",
  testMatch: [
    "**/src/__tests__/**/*.test.ts",
    "**/src/__tests__/**/*.test.tsx",
    "**/modules/*/src/__tests__/**/*.test.ts",
  ],
  setupFiles: ["<rootDir>/src/__tests__/setup.ts"],
  transform: {
    "^.+\\.[tj]sx?$": ["babel-jest", { configFile: path.join(__dirname, "babel.config.js") }],
  },
  transformIgnorePatterns: [
    "node_modules/(?!(.pnpm|expo[^/]*|@expo|react-native[^/]*|@react-native|@medora)/)",
    "node_modules/.pnpm/(?!(expo[^/]*|@expo|react-native[^/]*|@react-native)[^/]*/node_modules/(expo[^/]*|@expo|react-native[^/]*|@react-native))",
  ],
  moduleNameMapper: {
    "^@medora/contracts$": "<rootDir>/../../packages/contracts/src/index.ts",
    "^@medora/medical-policy$":
      "<rootDir>/../../packages/medical-policy/src/index.ts",
    "^@medora/prompts$": "<rootDir>/../../packages/prompts/src/index.ts",
    "^@medora/design-system$":
      "<rootDir>/../../packages/design-system/src/index.ts",
    "^react-native$": "<rootDir>/src/__tests__/reactNativeMock.ts",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
  collectCoverageFrom: [
    "src/api/**/*.ts",
    "src/i18n/**/*.ts",
    "src/state/**/*.ts",
  ],
};
