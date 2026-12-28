export function scheduleRecheck(deadline: number, run: () => void): () => void {
  if (!Number.isSafeInteger(deadline) || deadline <= 0) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const off = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    document.removeEventListener("visibilitychange", enqueue);
    window.removeEventListener("online", enqueue);
  };
  const enqueue = () => {
    off();
    if (!done) timer = setTimeout(recheck, 0);
  };
  const recheck = () => {
    off();
    if (done) return;
    const wait = deadline - Date.now();
    if (wait > 0) {
      timer = setTimeout(recheck, Math.min(wait, 2147483647));
      return;
    }
    if (document.visibilityState !== "visible" || !navigator.onLine) {
      document.addEventListener("visibilitychange", enqueue);
      window.addEventListener("online", enqueue);
      return;
    }
    done = true;
    run();
  };
  timer = setTimeout(
    recheck,
    Math.min(Math.max(0, deadline - Date.now()), 2147483647),
  );
  return () => {
    done = true;
    off();
  };
}
