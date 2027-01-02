import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useTheme } from '../../hooks/useTheme';
import { Modal } from '../ui/Modal';
import { Checkbox } from '../ui/Checkbox';
import { Select } from '../ui/Select';
import { buttonClass } from '../ui/buttonClass';
import { getInputClass, getLabelClass } from '../ui/formClasses';
import { getObservations } from '../../lib/api/observations';
import { previewSmartAlbum, type AlbumRules } from '../../lib/api/shares';
import { nightYears } from '../../lib/book';
import { ShareProblem } from './ShareProblem';
import { NO_RULES, RULE_CATALOGS, RULE_TYPES } from './smartRules';

interface Props {
  heading: string;
  confirmLabel: string;
  /** Asked for when the album is being made; left out when only its rules change. */
  withName?: boolean;
  initialRules?: AlbumRules;
  pending?: boolean;
  error?: Error | null;
  onConfirm: (rules: AlbumRules, name: string) => void;
  onClose: () => void;
}

/** A change to the rules is counted once it has stood for this long, so a row of quick choices is one request. */
const COUNT_AFTER_MS = 300;

/** The rules of a smart album, with how many pictures they hold as they are being chosen. */
export function SmartAlbumDialog({ heading, confirmLabel, withName = false, initialRules = NO_RULES, pending, error, onConfirm, onClose }: Props) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [name, setName] = useState('');
  const [rules, setRules] = useState(initialRules);
  const [counted, setCounted] = useState(initialRules);
  useEffect(() => {
    const timer = setTimeout(() => setCounted(rules), COUNT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [rules]);
  const preview = useQuery({ queryKey: ['smart-album-preview', counted], queryFn: () => previewSmartAlbum(counted) });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const nights = Array.isArray(observations.data) ? nightYears(observations.data) : [];
  const years = [...new Set([...nights, ...(initialRules.year !== null ? [String(initialRules.year)] : [])])].sort().reverse();
  const change = (patch: Partial<AlbumRules>) => setRules(current => ({ ...current, ...patch }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if ((!withName || name.trim()) && !pending) onConfirm(rules, name.trim());
  };
  const label = getLabelClass(isDark);
  const count = preview.data?.count;

  return (
    <Modal
      isOpen
      onClose={() => { if (!pending) onClose(); }}
      title={heading}
      className={`max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl border p-5 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-1">
          <h2 aria-hidden="true" className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{heading}</h2>
          <p className="text-xs text-slate-500">{t('sharing.smart.intro')}</p>
        </div>
        {withName && (
          <label className={`block ${label}`}>{t('sharing.albumName')}
            <input className={`${getInputClass(isDark)} mt-1.5`} value={name} maxLength={120} onChange={event => setName(event.target.value)} />
          </label>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>{t('sharing.smart.type')}
            <Select className="mt-1.5" value={rules.type} onChange={event => change({ type: event.target.value as AlbumRules['type'] })}>
              {RULE_TYPES.map(id => <option key={id} value={id}>{t(`sharing.smart.types.${id}`)}</option>)}
            </Select>
          </label>
          <label className={label}>{t('sharing.smart.catalog')}
            <Select className="mt-1.5" value={rules.catalog} onChange={event => change({ catalog: event.target.value as AlbumRules['catalog'] })}>
              {RULE_CATALOGS.map(id => <option key={id} value={id}>{t(`sharing.smart.catalogs.${id}`)}</option>)}
            </Select>
          </label>
          <label className={label}>{t('sharing.smart.year')}
            <Select className="mt-1.5" value={rules.year === null ? '' : String(rules.year)} onChange={event => change({ year: event.target.value ? Number(event.target.value) : null })}>
              <option value="">{t('sharing.smart.anyYear')}</option>
              {years.map(year => <option key={year} value={year}>{year}</option>)}
            </Select>
          </label>
          <label className={label}>{t('sharing.smart.perObject')}
            <Select className="mt-1.5" value={rules.bestPerObject ? 'best' : 'all'} onChange={event => change({ bestPerObject: event.target.value === 'best' })}>
              <option value="all">{t('sharing.smart.everyPicture')}</option>
              <option value="best">{t('sharing.smart.best')}</option>
            </Select>
          </label>
        </div>
        <div>
          <Checkbox checked={rules.favorites} onChange={favorites => change({ favorites })}>{t('sharing.smart.favoritesOnly')}</Checkbox>
          <Checkbox checked={rules.processed} onChange={processed => change({ processed })}>{t('sharing.smart.processedOnly')}</Checkbox>
        </div>
        <p role="status" className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          {count === undefined ? t('sharing.smart.counting') : count === 0 ? t('sharing.smart.noneMatch') : t('sharing.smart.match', { count })}
        </p>
        <ShareProblem error={error ?? preview.error} />
        <div className="flex justify-end gap-2">
          <button type="button" className={buttonClass('ghost', 'md', isDark)} onClick={onClose} disabled={pending}>{t('sharing.cancel')}</button>
          <button type="submit" className={buttonClass('primary', 'md', isDark)} disabled={(withName && !name.trim()) || pending}>{confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}
