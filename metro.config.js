const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const original = config.resolver.resolveRequest;
const sample = process.env.SEVENBAM_PREVIEW === 'roles';
const client = path.resolve(__dirname, 'src/lib/supabase.ts');

config.resolver.resolveRequest = (context, name, platform) => {
  // The CLI has a nested Router 58. Render web routes with the app's SDK 57
  // router so static export and the client use the same version.
  if (platform === 'web' && (name === 'expo-router' || name.startsWith('expo-router/'))) {
    context = { ...context, originModulePath: __filename };
  }
  const result = (original || context.resolveRequest)(context, name, platform);
  if (sample && result.filePath === client) {
    return { type: 'sourceFile', filePath: path.join(__dirname, '.expo/roles-data.js') };
  }
  return result;
};

module.exports = config;
