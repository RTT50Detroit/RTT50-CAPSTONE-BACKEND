import('./server.mjs').catch((error) => {
  console.error('Server startup failed:', error);
  process.exitCode = 1;
});
