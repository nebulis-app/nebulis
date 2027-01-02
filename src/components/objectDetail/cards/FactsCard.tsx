import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ObjectPanel } from '../../observationDetail/ObjectPanel';
import { Fact } from '../../ui/Panel';
import { CardDialog } from './CardDialog';
import { ShowAllButton, SideCard } from './SideCard';

/** The catalog figures people check, and the way to the rest of what the catalog says. */
export function FactsCard({ facts, open, onOpen }: { facts: { label: string; value: string }[]; open: boolean; onOpen: () => void }) {
  const { t } = useTranslation('library');
  return (
    <SideCard title={t('objectDetail.cards.facts')} summary={facts.map(f => f.value).join(' · ')}>
      {facts.length > 0 && (
        <dl className="mt-1 flex justify-between gap-4">
          {facts.map(f => <Fact key={f.label} {...f} />)}
        </dl>
      )}
      <ShowAllButton label={t('objectDetail.cards.more')} expanded={open} onClick={onOpen} />
    </SideCard>
  );
}

/** The catalog write-up, opened by the card and by the banner's "More" on any tab. */
export function AboutDialog({ onClose, ...panel }: ComponentProps<typeof ObjectPanel> & { onClose: () => void }) {
  const { t } = useTranslation(['library', 'observations']);
  return (
    <CardDialog wide title={t('observations:observationDetail.objectPanel.about', { name: panel.displayName })} onClose={onClose}>
      <ObjectPanel {...panel} hideHeader bare />
    </CardDialog>
  );
}
