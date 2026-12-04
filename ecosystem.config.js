// cr: Abdul MD
module.exports = {
  apps: [
    {
      name: 'Abdul MD',
      script: 'start.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
}
