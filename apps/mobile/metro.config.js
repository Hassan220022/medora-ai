// Metro config for the pnpm-workspace monorepo (PRD §7).
// Workspace packages (@medora/contracts, medical-policy, prompts,
// design-system) live at ../../packages and export TypeScript source.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

// Watch the whole workspace so edits in packages/* hot-reload.
config.watchFolders = [workspaceRoot];

// Resolve modules from the app first, then the workspace root (pnpm hoisting
// is limited; symlinked workspace deps need symlink resolution enabled).
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
config.resolver.unstable_enableSymlinks = true;

// expo-sqlite on web loads wa-sqlite.wasm as an asset (Expo SQLite web setup).
config.resolver.assetExts.push("wasm");

module.exports = config;
