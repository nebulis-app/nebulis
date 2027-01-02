import { useTranslation } from 'react-i18next';
import { Wand2 } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useBuiltInTools } from '../../hooks/useBuiltInTools';
import { processLink } from '../../lib/processLink';
import type { LightboxMenuItem } from './LightboxMenu';

/** The viewer's Process entry for a FITS picture; empty for any other, or when `picture` is null. */
export function useProcessItem(picture: Parameters<typeof processLink>[0] | null): LightboxMenuItem[] {
  const { t } = useTranslation('projects');
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { processing } = useBuiltInTools();
  const to = processing && picture && processLink(picture);
  if (!to) return [];
  return [{
    key: 'process', label: t('detail.process'), icon: <Wand2 className="h-4 w-4" />,
    onSelect: () => navigate(to, { state: { back: pathname + search } }),
  }];
}
