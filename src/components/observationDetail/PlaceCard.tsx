import { useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { CardDialog } from '../objectDetail/cards/CardDialog';
import { SideCard } from '../objectDetail/cards/SideCard';
import { Button } from '../ui/Button';
import { SitePanel } from './SitePanel';

/** Where the night was shot and with what. The map and the site picker open from it. */
export function PlaceCard({ site, facts }: { site: ComponentProps<typeof SitePanel>; facts: { label: string; value: string }[] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const title = t('observationDetail.nightPage.place');
  return (
    <SideCard
      title={title}
      summary={facts.map(f => f.value).join(' · ')}
      action={(site.isAdmin || site.coordinates) && (
        <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(true)}>
          {t(site.isAdmin ? 'observationDetail.nightPage.change' : 'observationDetail.nightPage.showMap')}
        </Button>
      )}
    >
      {facts.length > 0 && (
        <dl className="mt-1.5 space-y-1.5 text-sm">
          {facts.map(({ label, value }) => (
            <div key={label} className="flex items-baseline justify-between gap-4">
              <dt className={`shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{label}</dt>
              <dd className={`min-w-0 text-right font-medium tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {open && <CardDialog title={title} onClose={() => setOpen(false)}><SitePanel {...site} bare /></CardDialog>}
    </SideCard>
  );
}
