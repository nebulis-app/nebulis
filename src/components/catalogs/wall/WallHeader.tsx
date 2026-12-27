/**
 * Page header for the "My <catalog>" wall: a way back to the board, the wall's
 * own name, how much of the program it holds, and its controls, on the same
 * plain page header as every other page. The wall is the page, so nothing sits
 * above it but this.
 *
 * The figures describe the whole wall (narrowed by the visibility switch, which
 * the switch itself explains), never the image-kind filter, so choosing
 * Processed does not make the catalog look less complete.
 */
import { Check, Eye, LayoutGrid, Pencil, Rows3, Share2, Undo2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../../lib/formatLocale';
import { PageTitleRow } from '../../ui/PageTitleRow';
import { Pill } from '../../filters/toolbarParts';

export type WallKindFilter = 'all' | 'processed' | 'telescope';

interface Props {
  label: string;
  isDark: boolean;
  imaged: number;
  total: number;
  pct: number;
  /** The wall has not arrived yet; a zero would read as an empty catalog. */
  pending: boolean;
  /** Route back to the board this wall belongs to. */
  boardHref: string;

  kind: WallKindFilter;
  onKindChange: (kind: WallKindFilter) => void;
  counts: Record<'processed' | 'telescope', number>;
  observableOnly: boolean;
  onObservableOnlyChange: (on: boolean) => void;
  /** How many tiles rise above the site's minimum altitude. */
  observableTotal: number;
  hasSiteCoords: boolean;
  minAlt: number;

  uniform: boolean;
  onUniformChange: (uniform: boolean) => void;

  editing: boolean;
  /** Admins can rearrange the wall; everyone else gets the exported poster only. */
  canEdit: boolean;
  canExport: boolean;
  onStartEditing: () => void;
  onExport: () => void;
  onReset: () => void;
  onCancel: () => void;
  onDone: () => void;
  resetPending: boolean;
  savePending: boolean;
}

const BTN = 'inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium ring-1 ring-inset transition-colors sm:px-4';

export function WallHeader({
  label, isDark, imaged, total, pct, pending, boardHref,
  kind, onKindChange, counts,
  observableOnly, onObservableOnlyChange, observableTotal, hasSiteCoords, minAlt,
  uniform, onUniformChange,
  editing, canEdit, canExport, onStartEditing, onExport, onReset, onCancel, onDone,
  resetPending, savePending,
}: Props) {
  const { t } = useTranslation('catalogs');

  const secondary = `${BTN} ${
    isDark
      ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800'
      : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
  } disabled:opacity-50 disabled:cursor-not-allowed`;
  const primary = `${BTN} bg-action font-semibold text-action-ink ring-transparent hover:bg-action-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 disabled:opacity-60`;

  return (
    <PageTitleRow
      title={t('wall.title', { label })}
      isDark={isDark}
      back={{ to: boardHref, label: t('wall.backToBoard', { label }) }}
      showStats={!pending && total > 0}
      stats={[
        { value: `${formatNumber(imaged)} / ${formatNumber(total)}`, label: t(observableOnly ? 'wall.imagedVisible' : 'wall.imaged') },
        { value: `${pct}%`, label: t('wall.complete') },
      ]}
      actions={editing ? (
        <>
          <button type="button" onClick={onReset} disabled={resetPending} className={secondary}>
            <Undo2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('wall.edit.resetWall')}
          </button>
          <button type="button" onClick={onCancel} className={secondary}>
            <X className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('wall.edit.cancel')}
          </button>
          <button type="button" onClick={onDone} disabled={savePending} className={primary}>
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('wall.edit.done')}
          </button>
        </>
      ) : (
        <>
          {canEdit && (
            <button
              type="button"
              onClick={onStartEditing}
              aria-label={t('wall.edit.start')}
              className={secondary}
            >
              <Pencil className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">{t('wall.edit.start')}</span>
            </button>
          )}
          {canExport && (
            <button type="button" onClick={onExport} className={primary}>
              <Share2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('wall.poster.open')}
            </button>
          )}
        </>
      )}
    >
      {!editing && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label={t('wall.filterAria')} className="flex flex-wrap items-center gap-1.5">
            {(['all', 'processed', 'telescope'] as const).map(k => (
              <Pill kind="choice" key={k} active={kind === k} isDark={isDark} onClick={() => onKindChange(k)}>
                {t(`wall.filter.${k}`)}
                {k !== 'all' && <span className="text-xs tabular-nums opacity-60">{counts[k]}</span>}
              </Pill>
            ))}
          </div>

          <Pill
            active={observableOnly}
            isDark={isDark}
            disabled={!hasSiteCoords}
            onClick={() => onObservableOnlyChange(!observableOnly)}
            title={hasSiteCoords
              ? t('catalogToolbar.observableOnlyHelp', { deg: minAlt })
              : t('catalogToolbar.observableOnlyNoLocation')}
          >
            <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t('catalogToolbar.observableOnly', { deg: minAlt })}
            <span className="text-xs tabular-nums opacity-60">{observableTotal}</span>
          </Pill>

          {/* Both layouts named, the current one pressed: a single button labeled with the current mode reads as an action. */}
          <div role="group" aria-label={t('wall.layoutAria')} className="ml-auto flex flex-wrap items-center gap-1.5">
            {([false, true] as const).map(isUniform => (
              <Pill
                kind="choice"
                key={isUniform ? 'uniform' : 'mosaic'}
                active={uniform === isUniform}
                isDark={isDark}
                onClick={() => onUniformChange(isUniform)}
                title={isUniform ? t('wall.layoutUniform') : t('wall.layoutMosaic')}
              >
                {isUniform ? <Rows3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <LayoutGrid className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                {isUniform ? t('wall.uniform') : t('wall.mosaic')}
              </Pill>
            ))}
          </div>
        </div>
      )}
    </PageTitleRow>
  );
}
