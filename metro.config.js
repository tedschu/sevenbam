const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const original = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, name, platform) => {
  // The CLI has a nested Router 58. Render web routes with the app's SDK 57
  // router so static export and the client use the same version.
  if (platform === 'web' && (name === 'expo-router' || name.startsWith('expo-router/'))) {
    context = { ...context, originModulePath: __filename };
  }
  return (original || context.resolveRequest)(context, name, platform);
};

module.exports = config;
