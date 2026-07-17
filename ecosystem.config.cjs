module.exports = {
  apps: [{
    name: "opencode-bot",
    script: "./dist/index.js",
    cwd: __dirname,
    env: {
      NODE_ENV: "production",
    },
    // Restart if process uses more than 500MB
    max_memory_restart: "500M",
    // Exponential backoff on crash
    exp_backoff_restart_delay: 100,
    // Max restart attempts within min_uptime window before stopping
    max_restarts: 30,
    // Minimum uptime to consider startup successful (409 conflict + backoff может
    // занимать до 25 секунд, так что держим запас)
    min_uptime: "30s",
    // Log date format
    log_date_format: "YYYY-MM-DD HH:mm:ss Z",
    // Merge logs from all instances into one file
    merge_logs: true,
    // Time between automatic restarts
    restart_delay: 3000,
    // Auto-restart on dist changes (after npm run build)
    watch: ["dist"],
    watch_delay: 1000,
    watch_options: {
      followSymlinks: false,
      usePolling: false,
    },
    // Graceful shutdown — PM2 sends SIGINT, waits, then SIGKILL
    kill_timeout: 10000,
    listen_timeout: 3000,
  }],
};
