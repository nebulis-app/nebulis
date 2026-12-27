import { useEffect, useState } from 'react';
import { serverAnswers } from '../lib/chunkReload';

/**
 * For the screen shown when a page file failed to load. `reachable` is null
 * until the server has been asked. `retry` reloads the browser, the only thing
 * that clears a failed lazy load, and only once the server answers.
 */
export function usePageFileRetry() {
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let active = true;
    void serverAnswers().then(ok => { if (active) setReachable(ok); });
    return () => { active = false; };
  }, []);

  async function retry() {
    setChecking(true);
    const ok = await serverAnswers();
    if (ok) window.location.reload();
    setReachable(ok);
    setChecking(false);
  }

  return { reachable, checking, retry };
}
