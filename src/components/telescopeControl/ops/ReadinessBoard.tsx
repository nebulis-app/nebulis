/** The pre-flight check: what stands between the telescope and a good night, worst first, with what to do about each. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, ClipboardCheck } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { Tip } from '../../ui/Tip';
import { LevelIcon } from './parts';
import { buttonClasses } from '../styles';
import type { CheckId, CheckLevel, ReadinessCheck, Verdict } from '../../../lib/scopeReadiness';

interface Props {
  isDark: boolean;
  verdict: Verdict;
  checks: ReadinessCheck[];
  /** Takes the viewer to the Setup tab, where the connection key and polar alignment are. */
  onSetup: () => void;
  /** One column of cards, for the narrow column beside the mission card. */
  compact?: boolean;
  /** The element id the readiness list scrolls to; two panes on one page each pass their own. */
  domId?: string;
}

const ORDER: Record<CheckLevel, number> = { fail: 0, warn: 1, info: 2, ok: 3 };
/** The checks whose fix lives on the Setup tab. */
const SETUP_FIXES: readonly CheckId[] = ['control', 'polar', 'arm'];

export function ReadinessBoard({ isDark, verdict, checks, onSetup, compact = false, domId = 'scope-readiness' }: Props) {
  const { t } = useTranslation('settings');
  const [expanded, setExpanded] = useState(false);
  const o = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.${key}`, options);

  const sorted = [...checks].sort((a, b) => ORDER[a.level] - ORDER[b.level]);
  // What needs a look is always on screen as a full card. What passes folds into one line of small chips behind a toggle.
  const issues = sorted.filter(c => c.level === 'fail' || c.level === 'warn');
  const passing = sorted.filter(c => c.level !== 'fail' && c.level !== 'warn');
  const allClear = verdict === 'ready';
  const headline = verdict === 'unknown' ? o('verdict.unknown') : o(`verdict.${verdict}`, { count: issues.length });
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div id={domId} className="lg:scroll-mt-16">
      <SessionPanel
        className="!p-3 sm:!p-4 [&>div:first-child]:!mb-2"
        title={o('readiness.title')}
        icon={ClipboardCheck}
        aside={passing.length > 0 ? (
          <button type="button" className={`inline-flex items-center gap-1 text-xs ${muted} hover:text-accent-500`} aria-expanded={expanded} onClick={() => setExpanded(e => !e)}>
            {expanded ? o('readiness.hide') : o('readiness.show', { count: passing.length })}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        ) : undefined}
      >
        <p className="mb-2 text-sm font-semibold" role="status">
          {headline}
          {allClear && <span className={`ml-2 text-sm font-normal ${muted}`}>{o('readiness.allPass', { count: checks.length })}</span>}
        </p>
        {issues.length > 0 && (
          // Two columns only when the board itself is wide: it sits in a narrow column beside the picture on a tablet.
          <div className="@container">
          <ul className={`grid gap-2 ${compact ? '' : '@[34rem]:grid-cols-2'}`}>
            {issues.map(check => (
              <li key={check.id} className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}>
                <LevelIcon level={check.level} className="h-4 w-4" />
                {/* The name wraps rather than being cut: "Connection to th…" said nothing. */}
                <Tip text={o(`readiness.checks.${check.id}.${check.hint === 'unreachable' ? 'hintUnreachable' : 'hint'}`)} focusable className="min-w-0 flex-1 text-sm font-medium leading-snug">{o(`readiness.checks.${check.id}.title`)}</Tip>
                {check.value && <span className="shrink-0 font-display tabular-nums text-xs opacity-80">{check.value}</span>}
                {SETUP_FIXES.includes(check.id) && (
                  <button type="button" className={`${buttonClasses(isDark)} shrink-0 !px-2 !py-1 !text-xs`} onClick={onSetup}>
                    {o('readiness.openSetup')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          </div>
        )}
        {expanded && passing.length > 0 && (
          <ul className={`flex flex-wrap gap-1.5 ${issues.length > 0 ? 'mt-3' : ''}`}>
            {passing.map(check => (
              <li key={check.id} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}>
                <LevelIcon level={check.level} className="h-3.5 w-3.5" />
                <span>{o(`readiness.checks.${check.id}.title`)}</span>
                {check.value && <span className="font-display tabular-nums opacity-70">{check.value}</span>}
              </li>
            ))}
          </ul>
        )}
      </SessionPanel>
    </div>
  );
}
