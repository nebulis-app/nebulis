import { getSlideFocus } from '../../lib/api/library';
import type { FocusPoint } from './zoomOutPath';

/** Longer than this and the slide starts without it. */
const TIMEOUT_MS = 2000;
const requests = new Map<string, Promise<FocusPoint | null>>();

export function clearSlideFocusCache(): void {
  requests.clear();
}

function request(path: string): Promise<FocusPoint | null> {
  const known = requests.get(path);
  if (known) return known;
  const sent = getSlideFocus(path).then(
    ({ focus }) => focus,
    // A failure is asked again next time.
    () => { requests.delete(path); return null; },
  );
  requests.set(path, sent);
  return sent;
}

/**
 * The picture's focus point, or null when there is none or it takes too long. Never rejects. A slow request is kept,
 * so its answer is there the next time.
 */
export function loadSlideFocus(path: string): Promise<FocusPoint | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), TIMEOUT_MS);
    void request(path).then(focus => { clearTimeout(timer); resolve(focus); });
  });
}
