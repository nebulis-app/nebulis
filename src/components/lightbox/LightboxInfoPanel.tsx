import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Copy, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getLibraryFileLocation } from '../../lib/api/library';
import { Tip } from '../ui/Tip';

export interface InfoRow {
  label: string;
  value: string;
  /** Library path of the file this row names. Gives the row a button that copies the file's full path on disk. */
  copyPathOf?: string;
}

/**
 * Copies a file's full path. The path is fetched when the panel opens, not on click, so the click itself writes to the
 * clipboard: Safari refuses a clipboard write that follows a network wait. Without a path (still loading, or the server
 * could not resolve it) the button is not drawn.
 */
function CopyFilePath({ libraryPath }: { libraryPath: string }) {
  const { t } = useTranslation('library');
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const { data } = useQuery({
    queryKey: ['library-file-location', libraryPath],
    queryFn: () => getLibraryFileLocation(libraryPath),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!data) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.path);
      setState('copied');
    } catch {
      setState('failed');
    }
    setTimeout(() => setState('idle'), 1500);
  };
  const label = state === 'copied' ? t('lightboxFrame.copiedFilePath') : state === 'failed' ? t('lightboxFrame.copyFilePathFailed') : t('lightboxFrame.copyFilePath');

  return (
    <Tip text={label} describe={false} className="-my-2 -mr-2 inline-flex shrink-0">
      <button
        type="button"
        onClick={copy}
        aria-label={label}
        className={`inline-flex h-9 w-9 items-center justify-center rounded-full outline-none transition hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 ${
          state === 'copied' ? 'text-emerald-400' : 'text-white/60 hover:text-white'
        }`}
      >
        {state === 'copied' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      </button>
    </Tip>
  );
}

/**
 * File and object details, behind an Info button, so the header does not have to carry a file name.
 * Opens on the right of the stage, under the Details button in the toolbar, and closes with its own button, Escape (the
 * caller wires that) or a click anywhere outside it. The Details button is not "outside": it toggles the panel itself,
 * so a press on it must not close the panel just before it reopens it. The click that dismisses is not swallowed, so
 * it still does what it was aimed at. The annotation tile sits on the left, so the two never share a spot.
 */
export function LightboxInfoPanel({ rows, onClose, topOffset = 0 }: {
  rows: InfoRow[];
  onClose: () => void;
  /** Space already taken along the top of the stage (the annotation bar on a phone), in px. */
  topOffset?: number;
}) {
  const { t } = useTranslation('library');
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const onPress = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (panel.current?.contains(target) || target.closest('[data-lightbox-info-toggle]')) return;
      closeRef.current();
    };
    document.addEventListener('mousedown', onPress);
    return () => document.removeEventListener('mousedown', onPress);
  }, []);
  return (
    <aside
      ref={panel}
      aria-label={t('lightboxFrame.infoToggle')}
      style={{ top: 12 + topOffset, maxHeight: `calc(100% - ${24 + topOffset}px)` }}
      className="on-photo absolute right-3 z-30 w-64 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl
        on-dark bg-slate-950/90 p-4 shadow-2xl ring-1 ring-inset ring-white/10 backdrop-blur-xl"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-[0.9375rem] font-semibold text-white">{t('lightboxFrame.infoToggle')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('lightboxFrame.closeAria')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/60 outline-none transition hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <dl className="space-y-3">
        {rows.map(row => (
          <div key={row.label}>
            <dt className="text-[0.6875rem] font-medium uppercase tracking-[0.12em] text-white/45">{row.label}</dt>
            <dd className="mt-0.5 flex items-start gap-1 text-[0.8125rem] text-white/85">
              <span className="min-w-0 flex-1 break-words">{row.value}</span>
              {row.copyPathOf && <CopyFilePath libraryPath={row.copyPathOf} />}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
