import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { LB_CLOSE_BTN } from './chrome';

interface Props {
  /** Adds the Decide group (K, X, Z). Only review surfaces have it. */
  review: boolean;
  /** Adds the E row; only viewers with an editor do. */
  edit?: boolean;
  /** Adds the L row; only viewers with a favorite toggle do. */
  favorite?: boolean;
  onClose: () => void;
}

function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="min-w-[1.5rem] rounded-lg bg-white/10 px-1.5 py-0.5 text-center font-sans text-[0.6875rem] font-medium text-white/90">
      {children}
    </kbd>
  );
}

function Row({ keys, label }: { keys: ReactNode[]; label: string }) {
  return (
    <div className="flex items-center justify-between gap-6 py-1">
      <span className="text-[0.8125rem] text-white/75">{label}</span>
      <span className="flex flex-shrink-0 items-center gap-1">
        {keys.map((k, i) => <Key key={i}>{k}</Key>)}
      </span>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-[15rem] flex-1">
      <h3 className="mb-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-white/40">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Every key the viewer answers to, opened with `?`. The first-run hint names four of them and then
 * leaves, so this is where the rest (Shift to stay, Home and End, zoom) can be found again.
 * Keep the rows in step with `useLightboxKeys`.
 */
export function ShortcutsCard({ review, edit = false, favorite = false, onClose }: Props) {
  const { t } = useTranslation('library');
  const p = 'lightboxFrame.';
  return (
    <div
      className="on-dark absolute inset-0 z-30 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={t(`${p}shortcutsTitle`)}
        onClick={e => e.stopPropagation()}
        className="max-h-full w-full max-w-[44rem] overflow-y-auto rounded-2xl bg-slate-900/95 p-5 ring-1 ring-inset ring-white/15"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-[0.9375rem] font-semibold text-white">{t(`${p}shortcutsTitle`)}</h2>
          <button type="button" onClick={onClose} aria-label={t(`${p}shortcutsClose`)} className={LB_CLOSE_BTN}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          {review && (
            <Group title={t(`${p}groupDecide`)}>
              <Row keys={['K']} label={t(`${p}keepRow`)} />
              <Row keys={['X']} label={t(`${p}rejectRow`)} />
              <Row keys={['⇧', 'K / X']} label={t(`${p}stayRow`)} />
              <Row keys={['Z']} label={t(`${p}undoRow`)} />
            </Group>
          )}
          <Group title={t(`${p}groupNavigate`)}>
            <Row keys={[t(`${p}spaceKey`), '→']} label={t(`${p}nextRow`)} />
            <Row keys={['←']} label={t(`${p}prevRow`)} />
            <Row keys={['Home', 'End']} label={t(`${p}endsRow`)} />
            <Row keys={['Esc']} label={t(`${p}closeRow`)} />
          </Group>
          <Group title={t(`${p}groupView`)}>
            <Row keys={['F']} label={t(`${p}fitRow`)} />
            <Row keys={['1']} label={t(`${p}actualRow`)} />
            <Row keys={['+', '−']} label={t(`${p}zoomRow`)} />
            {edit && <Row keys={['E']} label={t(`${p}editRow`)} />}
            {favorite && <Row keys={['L']} label={t(`${p}favoriteRow`)} />}
            <Row keys={['D']} label={t(`${p}downloadRow`)} />
            <Row keys={['?']} label={t(`${p}helpRow`)} />
          </Group>
        </div>
      </div>
    </div>
  );
}
