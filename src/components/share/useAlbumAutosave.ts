import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateAlbum } from '../../lib/api/shares';

export interface AlbumDraft {
  title: string;
  description: string;
  /** Left out for a smart album, which picks its own pictures. */
  imageIds?: string[];
  coverImageId?: string | null;
}

/** Long enough that typing a title is one save, short enough to feel saved. */
const PAUSE_MS = 600;

/**
 * Saves the editor's draft shortly after it stops changing, and at once when the editor goes away, so there is
 * nothing to lose by leaving. Nothing is sent without a change: a save moves the album's date, which marks its
 * shared page as out of date.
 */
export function useAlbumAutosave(albumId: string, draft: AlbumDraft) {
  const qc = useQueryClient();
  const key = JSON.stringify(draft);
  const latest = useRef(draft);
  // What was last sent (to skip a repeat) and what the server has (to say "Saved").
  const sent = useRef(key);
  const [stored, setStored] = useState(key);
  const inFlight = useRef<{ key: string; saved: Promise<boolean> } | null>(null);
  const stopped = useRef(false);

  const { mutateAsync, isPending, error } = useMutation({
    // One at a time and in order, so an older save can never land after a newer one.
    scope: { id: `album-${albumId}` },
    mutationFn: (body: AlbumDraft) => updateAlbum(albumId, body),
    onSuccess: (_album, body) => {
      setStored(JSON.stringify(body));
      void qc.invalidateQueries({ queryKey: ['albums'] });
      void qc.invalidateQueries({ queryKey: ['album', albumId] });
    },
  });

  /** Resolves once the server has the draft as it is now, or with false if it would not take it. */
  const flush = useCallback((): Promise<boolean> => {
    const body = latest.current;
    const next = JSON.stringify(body);
    if (stopped.current) return Promise.resolve(true);
    if (next === sent.current) return inFlight.current?.key === next ? inFlight.current.saved : Promise.resolve(true);
    const before = sent.current;
    sent.current = next;
    const saved = mutateAsync(body).then(
      () => true,
      () => {
        sent.current = before; // The next change tries again; `error` says why.
        return false;
      },
    );
    inFlight.current = { key: next, saved };
    return saved;
  }, [mutateAsync]);

  useEffect(() => {
    latest.current = JSON.parse(key) as AlbumDraft;
    const timer = setTimeout(() => void flush(), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [key, flush]);

  useEffect(() => () => void flush(), [flush]);

  return {
    flush,
    /** For a delete: what is left unsaved no longer matters. */
    stop: () => { stopped.current = true; },
    saving: isPending || key !== stored,
    error,
  };
}
