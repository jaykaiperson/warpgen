// pm2 ecosystem — deployed at /opt/warpgen/backend.
module.exports = {
  apps: [
    {
      name: 'warpgen',
      cwd: '/opt/warpgen/backend',
      script: 'src/server.js',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '200M',
      autorestart: true,
      time: true,
    },
  ],
};
