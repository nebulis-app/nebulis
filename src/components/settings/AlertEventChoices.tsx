import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Info } from 'lucide-react';
import { ALERT_EVENT_GROUPS, DEW_LEAD_CHOICES, ISS_LEAD_CHOICES, ISS_MIN_ALTITUDE_CHOICES, POOR_NIGHT_POINT_CHOICES, type AlertDetails, type AlertEventType } from '../../lib/api/alerts';
import { radiusChoices } from '../../lib/distance';
import { useDistanceUnit } from '../../hooks/useDistanceUnit';
import { leadLabel } from './alertLead';
import { Select } from '../ui/Select';
import { Tip } from '../ui/Tip';

/**
 * One choice on one line: the box, its name, and at the right edge an (i) whose tooltip holds the explanation, so
 * the (i)s of a group form one column. The explanation is
 * also the box's description for a screen reader, so nothing is lost by taking it off the page.
 */
function ChoiceRow({ isDark, label, help, checked, disabled, onChange }: {
  isDark: boolean;
  label: string;
  help: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation('settings');
  const helpId = useId();
  return (
    <div className="flex min-h-9 items-center gap-1">
      <label className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={ev => onChange(ev.target.checked)}
          aria-describedby={helpId}
          className="shrink-0 accent-accent-500"
        />
        <span className={`text-[0.8125rem] ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{label}</span>
        <span id={helpId} className="sr-only">{help}</span>
      </label>
      <Tip text={help} describe={false} className="inline-flex shrink-0">
        <button
          type="button"
          aria-label={t('alerts.about', { name: label })}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${isDark ? 'text-slate-500 hover:bg-slate-800 hover:text-slate-300' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'}`}
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </Tip>
    </div>
  );
}

/** A group of alerts that folds. It starts open when one of its alerts is ticked, so what is on is always in view. */
function ChoiceGroup({ isDark, title, on, total, startOpen, children }: {
  isDark: boolean;
  title: string;
  on: number;
  total: number;
  startOpen: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(startOpen);
  const panelId = useId();
  return (
    <div className={`border-t first:border-t-0 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(o => !o)}
        className={`flex h-10 w-full items-center gap-2 rounded-lg pl-1 pr-3 text-left ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-100'}`}
      >
        <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-90' : ''} ${isDark ? 'text-slate-500' : 'text-slate-400'}`} aria-hidden="true" />
        <span className={`flex-1 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{title}</span>
        <span className={`text-[0.75rem] tabular-nums ${on > 0 ? (isDark ? 'text-slate-300' : 'text-slate-700') : (isDark ? 'text-slate-500' : 'text-slate-400')}`}>
          {t('alerts.groupCount', { on, total })}
        </span>
      </button>
      {open && <div id={panelId} className="pb-2 pl-7">{children}</div>}
    </div>
  );
}

const DETAILS = ['plan', 'dew'] as const;

/**
 * Which events one destination gets, and for the clear-night alert which extra lines it carries (tonight's plan, dew risk). The same choices
 * for a channel and for a phone, so both are set up the same way. The extras only show while "Clear night ahead" is ticked; their values are
 * kept if it is unticked and ticked again. The dew warning likewise shows how far ahead of the dew it should be sent, and the poor-night
 * alert how far below the object's other nights a night must fall, for this destination.
 *
 * The alerts are grouped by when they are sent (`ALERT_EVENT_GROUPS`), each group folding, one line per alert with its
 * explanation in a tooltip: seventeen alerts with two to four lines of help each made the dialog several screens long.
 */
export function AlertEventChoices({
  isDark, events, details, disabled, onChange,
}: {
  isDark: boolean;
  events: AlertEventType[];
  details: AlertDetails;
  disabled?: boolean;
  onChange: (next: { events: AlertEventType[]; details: AlertDetails }) => void;
}) {
  const { t } = useTranslation('settings');
  const distanceUnit = useDistanceUnit();
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';
  // Which groups had a ticked alert when the dialog opened: those start open. Read once, so ticking or unticking
  // never folds a group under the pointer.
  const [initialEvents] = useState(events);

  return (
    <fieldset>
      <legend className={`text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{t('alerts.eventsLabel')}</legend>
      <div className="mt-1">
        {ALERT_EVENT_GROUPS.map(group => (
        <ChoiceGroup
          key={group.id}
          isDark={isDark}
          title={t(`alerts.groups.${group.id}`)}
          on={group.events.filter(e => events.includes(e)).length}
          total={group.events.length}
          startOpen={group.events.some(e => initialEvents.includes(e))}
        >
        {group.events.map(e => (
          <div key={e}>
            <ChoiceRow
              isDark={isDark}
              label={t(`alerts.event.${e}.label`)}
              help={t(`alerts.event.${e}.help`)}
              checked={events.includes(e)}
              disabled={disabled}
              onChange={checked => onChange({ events: checked ? [...events, e] : events.filter(x => x !== e), details })}
            />
            {e === 'night.dew' && events.includes('night.dew') && (
              <label className="mb-2 ml-6 flex flex-wrap items-center gap-2.5 border-l pl-3.5 border-slate-700/50">
                <span className={`text-[0.8125rem] ${strong}`}>{t('alerts.detail.leadLabel')}</span>
                <Select
                  value={details.dewLeadMinutes}
                  disabled={disabled}
                  onChange={ev => onChange({ events, details: { ...details, dewLeadMinutes: Number(ev.target.value) } })}
                  isDark={isDark} size="sm" className="w-auto"
                  aria-label={t('alerts.detail.leadLabel')}
                >
                  {[...new Set<number>([...DEW_LEAD_CHOICES, details.dewLeadMinutes])].sort((x, y) => x - y).map(m => (
                    <option key={m} value={m}>{t('alerts.detail.lead', { time: leadLabel(m, t) })}</option>
                  ))}
                </Select>
              </label>
            )}
            {e === 'night.poor' && events.includes('night.poor') && (
              <label className="mb-2 ml-6 flex flex-wrap items-center gap-2.5 border-l pl-3.5 border-slate-700/50">
                <span className={`text-[0.8125rem] ${strong}`}>{t('alerts.detail.poorLabel')}</span>
                <Select
                  value={details.poorNightPoints}
                  disabled={disabled}
                  onChange={ev => onChange({ events, details: { ...details, poorNightPoints: Number(ev.target.value) } })}
                  isDark={isDark} size="sm" className="w-auto"
                  aria-label={t('alerts.detail.poorLabel')}
                >
                  {[...new Set<number>([...POOR_NIGHT_POINT_CHOICES, details.poorNightPoints])].sort((x, y) => x - y).map(p => (
                    <option key={p} value={p}>{t('alerts.detail.poorPoints', { count: p })}</option>
                  ))}
                </Select>
              </label>
            )}
            {e === 'iss.pass' && events.includes('iss.pass') && (
              <div className="mb-2 ml-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-l pl-3.5 border-slate-700/50">
                <label className="flex items-center gap-2.5">
                  <span className={`text-[0.8125rem] ${strong}`}>{t('alerts.detail.leadLabel')}</span>
                  <Select
                    value={details.issLeadMinutes ?? 10}
                    disabled={disabled}
                    onChange={ev => onChange({ events, details: { ...details, issLeadMinutes: Number(ev.target.value) } })}
                    isDark={isDark} size="sm" className="w-auto"
                    aria-label={t('alerts.detail.issLeadLabel')}
                  >
                    {[...new Set<number>([...ISS_LEAD_CHOICES, details.issLeadMinutes ?? 10])].sort((x, y) => x - y).map(m => (
                      <option key={m} value={m}>{t('alerts.detail.lead', { time: leadLabel(m, t) })}</option>
                    ))}
                  </Select>
                </label>
                <label className="flex items-center gap-2.5">
                  <span className={`text-[0.8125rem] ${strong}`}>{t('alerts.detail.issMinAltLabel')}</span>
                  <Select
                    value={details.issMinAltitude ?? 30}
                    disabled={disabled}
                    onChange={ev => onChange({ events, details: { ...details, issMinAltitude: Number(ev.target.value) } })}
                    isDark={isDark} size="sm" className="w-auto"
                    aria-label={t('alerts.detail.issMinAltLabel')}
                  >
                    {[...new Set<number>([...ISS_MIN_ALTITUDE_CHOICES, details.issMinAltitude ?? 30])].sort((x, y) => x - y).map(a => (
                      <option key={a} value={a}>{t('alerts.detail.issMinAlt', { deg: a })}</option>
                    ))}
                  </Select>
                </label>
              </div>
            )}
            {e === 'iss.transit' && events.includes('iss.transit') && (
              <label className="mb-2 ml-6 flex flex-wrap items-center gap-2.5 border-l pl-3.5 border-slate-700/50">
                <span className={`text-[0.8125rem] ${strong}`}>{t('alerts.detail.issTransitRadiusLabel')}</span>
                <Select
                  value={details.issTransitRadiusKm ?? 50}
                  disabled={disabled}
                  onChange={ev => onChange({ events, details: { ...details, issTransitRadiusKm: Number(ev.target.value) } })}
                  isDark={isDark} size="sm" className="w-auto"
                  aria-label={t('alerts.detail.issTransitRadiusLabel')}
                >
                  {radiusChoices(details.issTransitRadiusKm ?? 50, distanceUnit).map(r => (
                    <option key={r.km} value={r.km}>{r.label}</option>
                  ))}
                </Select>
              </label>
            )}
            {e === 'night.clear' && events.includes('night.clear') && (
              <div className="mb-1 ml-6 border-l pl-3.5 border-slate-700/50" role="group" aria-label={t('alerts.detail.group')}>
                {DETAILS.map(d => (
                  <ChoiceRow
                    key={d}
                    isDark={isDark}
                    label={t(`alerts.detail.${d}.label`)}
                    help={t(`alerts.detail.${d}.help`)}
                    checked={details[d]}
                    disabled={disabled}
                    onChange={checked => onChange({ events, details: { ...details, [d]: checked } })}
                  />
                ))}
              </div>
            )}
          </div>
        ))}
        </ChoiceGroup>
        ))}
      </div>
    </fieldset>
  );
}
