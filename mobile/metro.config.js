// Metro config for an npm-workspaces monorepo.
// Expo's default config already watches the workspace root and resolves hoisted node_modules.
// The shared @fitness/geo-engine package is written as TypeScript ESM with ".js" import specifiers
// (required by Node and Vitest), which Metro does not map to ".ts" on its own, so we do it here.
const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');
const fs = require('node:fs');

const config = getDefaultConfig(__dirname);
const geoEngineRoot = path.resolve(__dirname, '..', 'packages', 'geo-engine');
const upstreamResolve = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const fromGeoEngine = context.originModulePath.startsWith(geoEngineRoot);
  if (fromGeoEngine && moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    const asTs = path.resolve(path.dirname(context.originModulePath), moduleName.replace(/\.js$/, '.ts'));
    if (fs.existsSync(asTs)) return { type: 'sourceFile', filePath: asTs };
  }
  return (upstreamResolve ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;