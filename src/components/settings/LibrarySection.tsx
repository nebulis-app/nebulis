import { useTranslation } from 'react-i18next';
import type { Settings as SettingsType } from '../../types';
import { Sec, Row, Toggle, Seg, getInputClass } from './SettingsUI';
import { FilterAliasesSection } from './FilterAliasesSection';
import { ProcessingToolsSection } from './ProcessingToolsSection';
import { useAuth } from '../../contexts/AuthContext';

export type LibraryPane = 'display' | 'gallery' | 'slideshow' | 'organization' | 'processing';

export function LibrarySection({
  isDark,
  form,
  setForm,
  pane,
}: {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
  pane: LibraryPane;
}) {
  const { t } = useTranslation('settings');
  const { isAdmin } = useAuth();
  const imageSource = form.galleryImageSource ?? 'sky-survey';

  if (pane === 'gallery') {
    return (
      <Sec
        title={t('librarySection.gallery.title')}
        description={t('librarySection.gallery.description')}
        isDark={isDark}
      >
        <Row
          label={t('librarySection.display.galleryProcessedOnly.label')}
          description={t('librarySection.display.galleryProcessedOnly.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.galleryProcessedOnlyDefault ?? false}
            onChange={v => setForm(f => ({ ...f, galleryProcessedOnlyDefault: v }))}
            label={t('librarySection.display.galleryProcessedOnly.label')}
          />
        </Row>
        <Row
          label={t('librarySection.display.galleryFavorites.label')}
          description={t('librarySection.display.galleryFavorites.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.galleryFavoritesDefault ?? false}
            onChange={v => setForm(f => ({ ...f, galleryFavoritesDefault: v }))}
            label={t('librarySection.display.galleryFavorites.label')}
          />
        </Row>
      </Sec>
    );
  }

  if (pane === 'organization') {
    return (
      <>
      <Sec title={t('librarySection.organization.title')} isDark={isDark}>
        <Row
          label={t('librarySection.organization.preferCaldwell.label')}
          description={t('librarySection.organization.preferCaldwell.description')}
          isDark={isDark}
        >
          {/* A 2-value enum rendered as a toggle. If PREFERRED_CATALOGS in
             server/lib/types/appSettings.ts ever grows a third value, this
             must become a select — as-is, saving from here would silently
             overwrite that third value back to 'default'. */}
          <Toggle
            checked={(form.preferredCatalog ?? 'default') === 'caldwell'}
            onChange={v => setForm(f => ({ ...f, preferredCatalog: v ? 'caldwell' : 'default' }))}
            label={t('librarySection.organization.preferCaldwell.label')}
          />
        </Row>
        <Row
          label={t('librarySection.organization.groupByNight.label')}
          description={t('librarySection.organization.groupByNight.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.groupObservingNights ?? true}
            onChange={v => setForm(f => ({ ...f, groupObservingNights: v }))}
            label={t('librarySection.organization.groupByNight.label')}
          />
        </Row>
        <Row
          label={t('librarySection.organization.groupCompanions.label')}
          description={t('librarySection.organization.groupCompanions.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.groupCatalogCompanions ?? true}
            onChange={v => setForm(f => ({ ...f, groupCatalogCompanions: v }))}
            label={t('librarySection.organization.groupCompanions.label')}
          />
        </Row>
      </Sec>

        <FilterAliasesSection isDark={isDark} />
      </>
    );
  }

  if (pane === 'processing') {
    return (
      <>
      <Sec
        title={t('librarySection.processing.title')}
        description={t('librarySection.processing.description')}
        isDark={isDark}
      >
        <Row
          label={t('librarySection.organization.autoSolve.label')}
          description={t('librarySection.organization.autoSolve.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.annotateAutoSolve ?? true}
            onChange={v => setForm(f => ({ ...f, annotateAutoSolve: v }))}
            label={t('librarySection.organization.autoSolve.label')}
          />
        </Row>
        <Row
          label={t('librarySection.organization.autoMeasure.label')}
          description={t('librarySection.organization.autoMeasure.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.autoMeasureFrames ?? false}
            onChange={v => setForm(f => ({ ...f, autoMeasureFrames: v }))}
            label={t('librarySection.organization.autoMeasure.label')}
          />
        </Row>
        <Row
          label={t('librarySection.organization.snrGoal.label')}
          description={t('librarySection.organization.snrGoal.description')}
          isDark={isDark}
        >
          <input
            type="number"
            min={5}
            max={1000}
            step={5}
            value={form.snrGoal ?? 100}
            onChange={e => {
              const n = parseInt(e.target.value, 10);
              setForm(f => ({ ...f, snrGoal: Number.isFinite(n) && n >= 5 ? Math.min(n, 1000) : 100 }));
            }}
            aria-label={t('librarySection.organization.snrGoal.label')}
            className={`w-24 ${getInputClass(isDark)}`}
          />
        </Row>
        <Row
          label={t('librarySection.organization.solarSystem.label')}
          description={t('librarySection.organization.solarSystem.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.annotateSolarSystem ?? false}
            onChange={v => setForm(f => ({ ...f, annotateSolarSystem: v }))}
            label={t('librarySection.organization.solarSystem.label')}
          />
        </Row>
        <Row
          label={t('librarySection.organization.comets.label')}
          description={t('librarySection.organization.comets.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.cometEphemerides ?? false}
            onChange={v => setForm(f => ({ ...f, cometEphemerides: v }))}
            label={t('librarySection.organization.comets.label')}
          />
        </Row>
      </Sec>
      {isAdmin && <ProcessingToolsSection isDark={isDark} />}
      </>
    );
  }

  if (pane === 'slideshow') {
    return (
      <Sec
        title={t('librarySection.slideshow.title')}
        description={t('librarySection.slideshow.description')}
        isDark={isDark}
      >
        <Row
          label={t('librarySection.slideshow.style.label')}
          description={t('librarySection.slideshow.style.description')}
          isDark={isDark}
        >
          <Seg
            isDark={isDark}
            label={t('librarySection.slideshow.style.label')}
            value={form.slideshowStyle ?? 'kenBurns'}
            options={[
              { id: 'kenBurns', label: t('librarySection.slideshow.style.kenBurns') },
              { id: 'zoomOut', label: t('librarySection.slideshow.style.zoomOut') },
              { id: 'mix', label: t('librarySection.slideshow.style.mix') },
            ]}
            onChange={v => setForm(f => ({ ...f, slideshowStyle: v }))}
          />
        </Row>
        <Row
          label={t('librarySection.display.slideshowShowInfo.label')}
          description={t('librarySection.display.slideshowShowInfo.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.planetariumShowInfo ?? true}
            onChange={v => setForm(f => ({ ...f, planetariumShowInfo: v }))}
            label={t('librarySection.display.slideshowShowInfo.label')}
          />
        </Row>
        <Row
          label={t('librarySection.display.slideshowProcessedOnly.label')}
          description={t('librarySection.display.slideshowProcessedOnly.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.planetariumProcessedOnlyDefault ?? false}
            onChange={v => setForm(f => ({ ...f, planetariumProcessedOnlyDefault: v }))}
            label={t('librarySection.display.slideshowProcessedOnly.label')}
          />
        </Row>
        <Row
          label={t('librarySection.imageBehavior.rotate.label')}
          description={t('librarySection.imageBehavior.rotate.description')}
          isDark={isDark}
        >
          <Toggle
            checked={form.slideshowRotateCCW ?? false}
            onChange={v => setForm(f => ({ ...f, slideshowRotateCCW: v }))}
            label={t('librarySection.imageBehavior.rotate.label')}
          />
        </Row>
      </Sec>
    );
  }

  return (
    <>
      <Sec
        title={t('librarySection.display.title')}
        description={t('librarySection.display.description')}
        isDark={isDark}
      >
        <Row
          label={t('librarySection.display.cardPictures.label')}
          description={t('librarySection.display.cardPictures.description')}
          isDark={isDark}
        >
          <Seg
            isDark={isDark}
            value={imageSource}
            options={[
              { id: 'sky-survey', label: t('librarySection.display.cardPictures.reference') },
              { id: 'telescope', label: t('librarySection.display.cardPictures.telescope') },
            ]}
            onChange={v => setForm(f => ({ ...f, galleryImageSource: v }))}
          />
        </Row>
        <Row
          label={t('librarySection.display.objectPages.label')}
          description={t('librarySection.display.objectPages.description')}
          isDark={isDark}
        >
          <Seg
            isDark={isDark}
            value={form.objectPageLayout ?? 'media'}
            options={[
              { id: 'nights', label: t('librarySection.display.objectPages.nights') },
              { id: 'media', label: t('librarySection.display.objectPages.media') },
            ]}
            onChange={v => setForm(f => ({ ...f, objectPageLayout: v }))}
          />
        </Row>
        <Row
          label={t('librarySection.display.newObjects.label')}
          description={t('librarySection.display.newObjects.description')}
          isDark={isDark}
        >
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={365}
              step={1}
              value={form.libraryNewDays ?? 7}
              onChange={e => {
                const n = parseInt(e.target.value, 10);
                setForm(f => ({ ...f, libraryNewDays: Number.isFinite(n) && n >= 0 ? Math.min(n, 365) : 7 }));
              }}
              aria-label={t('librarySection.display.newObjects.label')}
              className={`w-20 ${getInputClass(isDark)}`}
            />
            <span className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('librarySection.display.newObjects.unit')}</span>
          </div>
        </Row>
      </Sec>
    </>
  );
}
