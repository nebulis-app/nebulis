import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import type { ImageEdit } from '../../lib/api/imageEdits';

/** What is known about the picture: the status bar under it. */
export function FactsBar({ edit }: { edit: ImageEdit }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { stack, capture } = edit;
  const strong = isDark ? 'text-slate-100' : 'text-slate-800';
  const facts = [
    ...(stack ? [
      t('edit.factIntegration', { minutes: Math.round(stack.exposureSec / 60) }),
      t('edit.factFrames', { used: stack.framesUsed, total: stack.framesTotal }),
      ...(stack.filter ? [stack.filter] : []),
      ...(stack.fwhmPx ? [t('edit.factStarWidth', { px: stack.fwhmPx.toFixed(1) })] : []),
    ] : []),
    ...(capture ? [
      t('edit.factIntegration', { minutes: Math.round(capture.integrationSec / 60) }),
      t('edit.factFramesStacked', { count: capture.frames }),
      ...(capture.filter ? [capture.filter] : []),
    ] : []),
    `${edit.width} × ${edit.height}`,
  ];
  return (
    <ul className={`flex flex-wrap gap-x-5 gap-y-1 border-t px-4 py-2 text-xs ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      {facts.map(fact => <li key={fact} className={`font-medium tabular-nums ${strong}`}>{fact}</li>)}
      {stack?.solved && <li className="text-emerald-500">{t('edit.factSolved')}</li>}
      {stack?.missing.map(kind => <li key={kind} className="text-accent-500">{t(`edit.factNo_${kind}`)}</li>)}
    </ul>
  );
}
