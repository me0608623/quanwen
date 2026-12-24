import type { PoolWatch } from './pool-watch';

const safe = (run: () => void): void => {
  try {
    run();
  } catch {
    /* never throw */
  }
};

export function watchPool(
  pool: Pick<import('pg').Pool, 'on' | 'off' | 'waitingCount'>,
  watch: Pick<PoolWatch, 'connection' | 'sample'>,
  rss: () => number,
): () => void {
  const onError = (): void => safe(() => watch.connection(true));
  const onAcquire = (): void => safe(() => watch.connection(false));
  const sample = (): void => safe(() => watch.sample(rss(), pool.waitingCount));

  pool.on('error', onError);
  pool.on('acquire', onAcquire);
  sample();

  const timer = setInterval(sample, 60_000);
  timer.unref();

  return () => {
    clearInterval(timer);
    pool.off('acquire', onAcquire);
    pool.off('error', onError);
  };
}
