/**
 * The control center for a DWARF 3: the telescope switcher across the top, what its cameras see now (DwarfLivePanel, for admins) and what
 * the DWARF holds for tonight (DwarfSchedulePanel). A DWARF is run by its own shooting schedule, sent from the planner's Run on telescope.
 */
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { getActiveSite } from '../lib/api/sites';
import { listTelescopes } from '../lib/api/telescopes';
import { DwarfLivePanel } from '../components/telescopeControl/DwarfLivePanel';
import { DwarfSchedulePanel } from '../components/telescopeControl/DwarfSchedulePanel';

export function DwarfControl({ id, leading }: { id: string; leading?: ReactNode }) {
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const { data: telescopes } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const { data: site } = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 60_000 });
  const profile = telescopes?.find(p => p.id === id);

  return (
    <div className="-mt-3 space-y-3">
      <section aria-label={t('telescopeControl.bar.label')} className="hero-soft hero-flat">
        <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
          <h1 className="sr-only">{profile?.name ?? ''}</h1>
          {leading}
        </div>
      </section>
      {isAdmin && <DwarfLivePanel isDark={isDark} telescopeId={id} />}
      <DwarfSchedulePanel isDark={isDark} isAdmin={isAdmin} telescopeId={id} timeZone={site?.timezone} />
    </div>
  );
}
