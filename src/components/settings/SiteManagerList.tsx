import { useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2, Star, Compass } from 'lucide-react';
import { getSites, deleteSite, setDefaultSite, updateSite, hasLocation, type ObservingSite } from '../../lib/api/sites';
import { AddListButton } from './SettingsUI';
import { Tip } from '../ui/Tip';
import { SitesMap } from './SitesMap';
import { SiteEditorModal } from './SiteEditorModal';
import { VisibleSkyEditor } from '../ui/VisibleSkyEditor';
import { ConfirmModal } from '../ConfirmModal';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { FrameMoreMenu } from '../frameReview/FrameMoreMenu';
import type { VisibleSkyMap } from '../../lib/visibilityCheck';

/**
 * The observing-sites list: add/edit/delete/set-default, plus a per-row
 * "Set Visible Sky" action. Shared by the Settings page (inline) and
 * SiteManagerModal (as a popup reachable from the top-nav location menu), so
 * there is exactly one place this logic lives.
 *
 * Sky-mask editing is per-row rather than "whichever site is currently
 * active" — editing site B's mask must not require switching to site B
 * first.
 *
 * With `showMap` the map sits beside the list on a wide window and above it on
 * a narrow one. The list runs edge to edge, so the parent adds no padding.
 */
export function SiteManagerList({ isDark, showMap = false, startAdding = false }: { isDark: boolean; showMap?: boolean; startAdding?: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const [showAddModal, setShowAddModal] = useState(startAdding);
  const [editing, setEditing] = useState<ObservingSite | null>(null);
  const [editingSky, setEditingSky] = useState<ObservingSite | null>(null);
  const [deleting, setDeleting] = useState<ObservingSite | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: sites = [] } = useQuery({
    queryKey: ['sites'],
    queryFn: getSites,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['sites'] });
    queryClient.invalidateQueries({ queryKey: ['settings'] });
    queryClient.invalidateQueries({ queryKey: ['active-site'] });
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteSite(id),
    onSuccess: () => { invalidateAll(); setDeleting(null); },
  });

  const setDefaultMutation = useMutation({
    mutationFn: (id: string) => setDefaultSite(id),
    onSuccess: invalidateAll,
  });

  const saveSkyMutation = useMutation({
    mutationFn: ({ id, map }: { id: string; map: VisibleSkyMap }) => updateSite(id, { visibleSkyMap: map }),
    onSuccess: () => { invalidateAll(); setEditingSky(null); },
  });

  // Narrow the mutation error to a display string once, with instanceof, rather
  // than asserting Error at the render site. A thrown non-Error still renders
  // the generic fallback instead of reading `.message` off something that
  // hasn't got one.
  const rawMutationError: unknown = deleteMutation.error ?? saveSkyMutation.error;
  const mutationError = rawMutationError
    ? (rawMutationError instanceof Error ? rawMutationError.message : t('siteManager.genericSaveError'))
    : null;

  const hasMap = showMap && sites.some(hasLocation);
  const line = isDark ? 'border-slate-800' : 'border-slate-200';

  return (
    <div className={hasMap ? 'min-[90rem]:grid min-[90rem]:grid-cols-[minmax(0,2fr)_minmax(45rem,3fr)]' : undefined}>
      {showAddModal && (
        <SiteEditorModal isDark={isDark} stacked onClose={() => setShowAddModal(false)} />
      )}
      {editing && (
        <SiteEditorModal isDark={isDark} stacked existing={editing} onClose={() => setEditing(null)} />
      )}
      {editingSky && (
        <VisibleSkyEditor
          open
          initialMap={editingSky.visibleSkyMap}
          onSave={(map) => saveSkyMutation.mutate({ id: editingSky.id, map })}
          onClose={() => setEditingSky(null)}
        />
      )}
      {deleting && (
        <ConfirmModal
          title={t('siteManager.deleteSiteTitle')}
          message={t('siteManager.deleteSiteConfirm', { name: deleting.name })}
          confirmLabel={t('siteManager.delete')}
          pending={deleteMutation.isPending}
          onConfirm={() => deleteMutation.mutate(deleting.id)}
          onCancel={() => setDeleting(null)}
        />
      )}

      {mutationError && (
        <p className="col-span-full px-5 pt-4 text-sm text-red-400">{mutationError}</p>
      )}

      {hasMap && (
        <div className="p-4 sm:p-5">
          <div className="min-[90rem]:sticky min-[90rem]:top-20">
            <SitesMap sites={sites} selectedId={selectedId} onSelect={setSelectedId} isDark={isDark} />
          </div>
        </div>
      )}

      <div className={`@container ${hasMap ? `min-w-0 border-t min-[90rem]:border-t-0 min-[90rem]:border-l ${line}` : ''}`}>
        <div className={`divide-y overflow-hidden ${isDark ? 'divide-slate-800' : 'divide-slate-200'} ${hasMap ? 'min-[90rem]:rounded-tr-2xl' : showMap ? 'rounded-t-2xl' : ''}`}>
          <div aria-hidden="true" className={`hidden ${ROW} py-2.5 text-[0.6875rem] font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            <span>{t('siteManager.columns.site')}</span>
            <span className="text-right">{t('siteManager.columns.coordinates')}</span>
            <span className="pl-3">{t('siteManager.columns.bortle')}</span>
            <span>{t('siteManager.columns.minAlt')}</span>
            <span>{t('siteManager.columns.sky')}</span>
          </div>
          {sites.map(site => (
            <SiteRow
              key={site.id}
              site={site}
              isDark={isDark}
              highlighted={selectedId === site.id}
              onHover={(on) => setSelectedId(on ? site.id : null)}
              onEdit={() => setEditing(site)}
              onSetSky={() => setEditingSky(site)}
              onSetDefault={() => setDefaultMutation.mutate(site.id)}
              onDelete={() => setDeleting(site)}
              canDelete={sites.length > 1}
              isPending={deleteMutation.isPending || setDefaultMutation.isPending}
            />
          ))}
        </div>

        <div className={`border-t p-4 sm:p-5 ${line}`}>
          <AddListButton isDark={isDark} onClick={() => setShowAddModal(true)}>
            {t('siteManager.addSite')}
          </AddListButton>
        </div>
      </div>
    </div>
  );
}

/** One line of the list. With room for them the details are columns under one heading each, so they line up from row to row;
 *  the heading row uses the same tracks. The last track is the four 32px icon buttons. */
const ROW = 'items-center gap-3 px-5 @[44rem]:grid @[44rem]:gap-4 @[44rem]:grid-cols-[minmax(0,1fr)_4.75rem_3.75rem_4.25rem_5.75rem_8.75rem]';

/** A value in its column. The heading is out of sight for a screen reader moving by row, so each value says it too. */
function Cell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <span className={className}><span className="sr-only">{label}: </span>{children}</span>;
}

function SiteRow({
  site,
  isDark,
  highlighted,
  onHover,
  onEdit,
  onSetSky,
  onSetDefault,
  onDelete,
  canDelete,
  isPending,
}: {
  site: ObservingSite;
  isDark: boolean;
  highlighted: boolean;
  onHover: (on: boolean) => void;
  onEdit: () => void;
  onSetSky: () => void;
  onSetDefault: () => void;
  onDelete: () => void;
  canDelete: boolean;
  isPending: boolean;
}) {
  const { t } = useTranslation('settings');
  const hasSkyMap = site.visibleSkyMap.length > 0;
  const coordinates = hasLocation(site) ? `${site.latitude.toFixed(4)}, ${site.longitude.toFixed(4)}` : t('siteManager.noCoordinates');
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  // Below Tailwind's `sm`, four icons leave the name no room: they become one menu with words.
  const isPhone = useMediaQuery('(max-width: 639.98px)');

  return (
    <div
      onClick={onEdit}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      className={`flex ${ROW} py-3.5 cursor-pointer transition ${
        highlighted ? (isDark ? 'bg-slate-800/50' : 'bg-slate-50') : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className={"flex flex-wrap items-center gap-x-2 gap-y-1"}>
          <span className={`min-w-0 break-words text-sm font-medium ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
            {site.name}
          </span>
          {site.isDefault && (
            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[0.625rem] font-medium border shrink-0 ${
              isDark ? 'bg-accent-500/15 text-accent-300 border-accent-500/30' : 'bg-accent-100 text-accent-700 border-accent-300'
            }`}>
              <Star className="w-2.5 h-2.5" /> {t('siteManager.default')}
            </span>
          )}
        </div>
        {site.timezone && <p className={`mt-1 hidden text-xs @[44rem]:block ${muted}`}>{site.timezone}</p>}
        {/* No room for columns (a phone, the popup): where it is on one line, its sky on the next. */}
        <div className={`mt-1.5 space-y-1 text-xs @[44rem]:hidden ${muted}`}>
          <p>{[coordinates, site.timezone].filter(Boolean).join(' · ')}</p>
          <p className="first-letter:uppercase">
            {[
              site.bortleClass != null ? t('siteManager.bortle', { class: site.bortleClass }) : null,
              t('siteManager.minAlt', { degrees: site.minAlt }),
              hasSkyMap ? t('siteManager.skyMapped') : t('siteManager.skyNotMapped'),
            ].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>

      <div className={`hidden text-[0.8125rem] tabular-nums @[44rem]:contents ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
        <Cell label={t('siteManager.columns.coordinates')}>
          {/* One above the other and right aligned, so the decimals line up down the column. */}
          {hasLocation(site)
            ? <span className="block text-right"><span className="block">{site.latitude.toFixed(4)}</span><span className="block">{site.longitude.toFixed(4)}</span></span>
            : <span className="block text-right">–</span>}
        </Cell>
        <Cell label={t('siteManager.columns.bortle')} className="pl-3">{site.bortleClass ?? '–'}</Cell>
        <Cell label={t('siteManager.columns.minAlt')}>{site.minAlt}°</Cell>
        <Cell label={t('siteManager.columns.sky')}>{hasSkyMap ? t('siteManager.columns.mapped') : t('siteManager.columns.notMapped')}</Cell>
      </div>

      {/* Always visible: hiding these until hover made "set as default" and
          the sky map undiscoverable, and unreachable on touchscreens. */}
      {isPhone ? (
        // The menu is portaled, but React still bubbles its clicks here: without this they would open the editor.
        <div className="shrink-0 self-start" onClick={e => e.stopPropagation()}>
          <FrameMoreMenu
            filled
            overDialog
            tip={false}
            label={t('siteManager.actionsFor', { name: site.name })}
            items={[
              { id: 'sky', label: t('siteManager.setVisibleSky'), icon: Compass, onSelect: onSetSky },
              { id: 'default', label: site.isDefault ? t('siteManager.default') : t('siteManager.setAsDefault'), icon: Star, disabled: isPending || site.isDefault, onSelect: onSetDefault },
              { id: 'edit', label: t('siteManager.edit'), icon: Pencil, onSelect: onEdit },
              { id: 'delete', label: t('siteManager.delete'), icon: Trash2, danger: true, title: canDelete ? undefined : t('siteManager.cannotDeleteLast'), disabled: isPending || !canDelete, onSelect: onDelete },
            ]}
          />
        </div>
      ) : (
        <div className="flex items-center gap-1 shrink-0">
          <Tip text={t('siteManager.setVisibleSky')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onSetSky(); }}
              aria-label={t('siteManager.setVisibleSky')}
              className={`p-2 rounded-lg transition ${isDark ? 'text-slate-400 hover:text-teal-400 hover:bg-slate-800' : 'text-slate-500 hover:text-teal-600 hover:bg-slate-100'}`}
            >
              <Compass className="w-4 h-4" />
            </button>
          </Tip>
          {/* Every row gets the star so the icon columns line up: filled and
              inert on the default site, an outline button that sets it on the
              others. */}
          <Tip
            text={site.isDefault ? t('siteManager.default') : t('siteManager.setAsDefault')}
            describe={false}
            className="inline-flex"
          >
            <button
              type="button"
              onClick={e => { e.stopPropagation(); if (!site.isDefault) onSetDefault(); }}
              disabled={isPending || site.isDefault}
              aria-pressed={site.isDefault}
              aria-label={site.isDefault ? t('siteManager.default') : t('siteManager.setAsDefault')}
              className={`p-2 rounded-lg transition ${
                site.isDefault
                  ? 'cursor-default text-accent-400'
                  : `disabled:opacity-40 ${isDark ? 'text-slate-400 hover:text-accent-400 hover:bg-slate-800' : 'text-slate-500 hover:text-accent-600 hover:bg-slate-100'}`
              }`}
            >
              <Star className={`w-4 h-4 ${site.isDefault ? 'fill-current' : ''}`} />
            </button>
          </Tip>
          <Tip text={t('siteManager.edit')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onEdit(); }}
              aria-label={t('siteManager.edit')}
              className={`p-2 rounded-lg transition ${isDark ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <Pencil className="w-4 h-4" />
            </button>
          </Tip>
          <Tip
            text={canDelete ? t('siteManager.delete') : t('siteManager.cannotDeleteLast')}
            describe={false}
            className="inline-flex"
          >
            <button
              type="button"
              onClick={e => { e.stopPropagation(); onDelete(); }}
              disabled={isPending || !canDelete}
              aria-label={canDelete ? t('siteManager.delete') : t('siteManager.cannotDeleteLast')}
              className={`p-2 rounded-lg transition disabled:opacity-40 ${
                isDark ? 'text-slate-400 hover:text-red-400 hover:bg-slate-800' : 'text-slate-500 hover:text-red-600 hover:bg-slate-100'
              }`}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </Tip>
        </div>
      )}
    </div>
  );
}
