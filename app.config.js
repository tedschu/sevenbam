// Local client rendering avoids the development router's static rendering error.
module.exports = ({ config }) => {
  if (process.env.SEVENBAM_LOCAL_WEB !== '1') return config;
  return { ...config, web: { ...config.web, output: 'single' } };
};
