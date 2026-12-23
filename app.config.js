// Local client rendering avoids the development router's static rendering error.
module.exports = ({ config }) => {
  if (process.env.SEVENBAM_LOCAL_WEB !== '1') return config;
  const local = { ...config, web: { ...config.web, output: 'single' } };
  if (process.env.SEVENBAM_PREVIEW !== 'roles') return local;
  return {
    ...local,
    experiments: { ...config.experiments, typedRoutes: false },
    plugins: config.plugins.map(p => p === 'expo-router' ? [p, {root: '.expo/roles-preview'}] : p),
  };
};
