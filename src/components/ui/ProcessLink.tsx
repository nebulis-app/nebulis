import { Wand2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useBuiltInTools } from '../../hooks/useBuiltInTools';
import { processLink } from '../../lib/processLink';
import { Tip } from './Tip';

/** The Process button on a picture's tile. Nothing for a picture that is not FITS. */
export function ProcessLink({ picture, wrapClass, className }: {
  picture: Parameters<typeof processLink>[0];
  /** Places the button on the tile. */
  wrapClass: string;
  className: string;
}) {
  const { t } = useTranslation('projects');
  const { pathname, search } = useLocation();
  const { processing } = useBuiltInTools();
  const to = processing ? processLink(picture) : null;
  if (!to) return null;
  return (
    <Tip text={t('detail.process')} describe={false} className={wrapClass}>
      <Link to={to} state={{ back: pathname + search }} onClick={e => e.stopPropagation()} draggable={false} aria-label={t('detail.process')} className={className}>
        <Wand2 className="h-3.5 w-3.5" />
      </Link>
    </Tip>
  );
}
