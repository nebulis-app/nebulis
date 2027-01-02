import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * A text box whose value lives in the URL. What is typed stays local and reaches the URL after a short pause:
 * writing it on every letter rendered the box back from a URL that was behind, and fast typing lost letters.
 *
 * Any other navigation (Back, a link, a filter) puts the URL's value in the box and drops the pending write,
 * so a late write cannot undo it. A page's own filter change must write the draft into the URL with it, and call
 * `carry` first: letters typed before that change lands are then kept too.
 *
 * `commit` must replace the history entry, not add one.
 */
export function useUrlDraft(urlValue: string, commit: (value: string) => void, delayMs = 250) {
  const { key } = useLocation();
  const [state, setState] = useState<{ key: string; draft: string; sent: string | null }>(
    { key, draft: urlValue, sent: null },
  );
  // Our own write landing keeps what was typed since; every other navigation takes the URL's value.
  const draft = state.key === key || urlValue === state.sent ? state.draft : urlValue;
  if (state.key !== key) setState({ key, draft, sent: null });

  const commitRef = useRef(commit);
  useEffect(() => { commitRef.current = commit; });

  useEffect(() => {
    if (draft === urlValue) return;
    const timer = setTimeout(() => {
      setState(s => ({ ...s, sent: s.draft }));
      commitRef.current(draft);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [draft, urlValue, key, delayMs]);

  const setDraft = (value: string) => setState(s => ({ ...s, draft: value }));
  const carry = () => setState(s => ({ ...s, sent: s.draft }));
  return [draft, setDraft, carry] as const;
}
