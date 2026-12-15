export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { initLogger } = await import('./lib/logger');
    const { initScheduler } = await import('./lib/scheduler');
    
    initLogger();
    initScheduler();
    if (process.env.BLOG_LOCAL_TRANSLATION === '1') {
      const { initTranslationWorker } = await import('./lib/translation-worker');
      initTranslationWorker();
    }
  }
}
