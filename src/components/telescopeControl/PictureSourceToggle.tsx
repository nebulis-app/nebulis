import { useTranslation } from 'react-i18next';
import { Aperture, Layers, Radio, type LucideIcon } from 'lucide-react';
import { Tip } from '../ui/Tip';
import { selectedClasses } from './styles';

/** Where the picture comes from: the telescope's own stack, its live frame with no stacking, or its wide-angle camera. */
export type PictureSource = 'scope' | 'live' | 'wide';

const PICTURE_SOURCES: PictureSource[] = ['scope', 'live', 'wide'];

const ICON: Record<PictureSource, LucideIcon> = { scope: Layers, live: Radio, wide: Aperture };

interface Props {
  isDark: boolean;
  source: PictureSource;
  onChange: (source: PictureSource) => void;
}

/** The two cameras as one switch at the top of the Camera panel. The picture follows it. */
export function PictureSourceToggle({ isDark, source, onChange }: Props) {
  const { t } = useTranslation('settings');
  const hint: Record<PictureSource, string> = {
    scope: t('telescopeControl.liveStack.intro'),
    live: t('telescopeControl.liveStack.liveIntro'),
    wide: t('telescopeControl.liveStack.wideIntro'),
  };
  return (
    <div
      role="radiogroup"
      aria-label={t('telescopeControl.liveStack.source.label')}
      className={`flex gap-0.5 rounded-xl border p-0.5 ${isDark ? 'border-slate-700 bg-slate-800/80' : 'border-slate-200 bg-slate-50'}`}
    >
      {PICTURE_SOURCES.map(option => {
        const Icon = ICON[option];
        const label = t(`telescopeControl.liveStack.source.${option}`);
        const active = source === option;
        return (
          <Tip key={option} text={hint[option]} describe={false} className="flex min-w-0 flex-1">
            <button
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(option)}
              className={`flex min-h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition ${
                active ? selectedClasses(isDark) : isDark ? 'text-slate-300 hover:bg-slate-700' : 'text-slate-600 hover:bg-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </button>
          </Tip>
        );
      })}
    </div>
  );
}
