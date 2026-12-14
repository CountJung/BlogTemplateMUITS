// A persistent esbuild worker can hold the test's temporary cwd open on Windows.
if (process.platform === 'win32') process.env.ESBUILD_WORKER_THREADS = '0';
require('tsx/cjs');
