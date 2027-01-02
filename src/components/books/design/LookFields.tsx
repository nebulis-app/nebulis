import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { choiceSelected } from '../../filters/selection';
import { Checkbox } from '../../ui/Checkbox';
import { Select } from '../../ui/Select';
import { BOOK_FACTS, BOOK_NIGHTS, type BookLook } from '../../../lib/bookDesign';
import { Field } from './Field';
import { LayoutPicker } from './LayoutPicker';

/** "Pictures per object": the main one only, up to a few, or all (0). */
const PICTURES_PER_OBJECT = [1, 2, 3, 4, 6, 12, 0];

const FACT_NAMES: Record<(typeof BOOK_FACTS)[number], string> = {
  type: 'type', constellation: 'constellation', magnitude: 'magnitude', size: 'size', distance: 'distance', position: 'position', names: 'alsoKnownAs',
  integration: 'integration', frames: 'frames', dates: 'span', telescopes: 'rig', filters: 'filters',
};

/**
 * What an object's pages show. The same choices serve the whole book and one object: `own` lists what that object has
 * of its own, and each such choice can go back to the book's (`onReset`). `chosen`: its pictures were picked by hand,
 * so their number is not a choice.
 */
export function LookFields({ id, look, own, chosen = false, collapsible = false, onChange, onReset }: {
  id: string;
  look: BookLook;
  own: Partial<BookLook> | null;
  chosen?: boolean;
  /** In the whole-book step: keep the three groups after Layout folded behind summary rows. */
  collapsible?: boolean;
  onChange: (patch: Partial<BookLook>) => void;
  onReset?: (keys: (keyof BookLook)[]) => void;
}) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const { isDark } = useTheme();
  const [open, setOpen] = useState({ shows: false, nights: false, facts: false });
  const reset = (...keys: (keyof BookLook)[]) => (onReset && own && keys.some(k => own[k] !== undefined) ? () => onReset(keys) : null);
  const chip = (on: boolean) => `min-h-9 rounded-full px-3 text-xs font-medium ${on ? choiceSelected(isDark) : isDark ? 'text-slate-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-100'}`;
  const section = `border-t pt-5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const box = (key: 'captions' | 'compare' | 'opening' | 'story' | 'notes' | 'moon' | 'weather') => (
    <Checkbox key={key} className="!min-h-8 !gap-2" checked={look[key]} onChange={on => onChange({ [key]: on })}>{t(`books.look.${key}`)}</Checkbox>
  );
  const showsKeys = ['opening', 'story', 'notes', 'captions', 'compare'] as const;
  const showsSummary = showsKeys.filter(k => look[k]).map(k => t(`books.look.${k}`)).join(', ') || t('books.nights.none');
  const nightsSummary = [
    t(`books.nights.${look.nights}`),
    ...(look.nights !== 'none' ? [look.moon ? t('books.look.moon') : null, look.nights === 'list' && look.weather ? t('books.look.weather') : null] : []),
  ].filter(Boolean).join(' · ');
  const factsSummary = look.facts.length ? look.facts.map(f => to(`objectStory.facts.${FACT_NAMES[f]}`)).join(', ') : t('books.nights.none');

  const showsContent = <div className="grid gap-x-4 sm:grid-cols-2">{showsKeys.map(box)}</div>;
  const nightsContent = (
    <>
      <div className="flex flex-wrap gap-2">
        {BOOK_NIGHTS.map(n => (
          <button key={n} type="button" aria-pressed={look.nights === n} className={chip(look.nights === n)} onClick={() => onChange({ nights: n })}>{t(`books.nights.${n}`)}</button>
        ))}
      </div>
      {(look.nights === 'list' || look.nights === 'chart') && (
        <div className="mt-2 flex flex-wrap gap-x-5">{box('moon')}{look.nights === 'list' && box('weather')}</div>
      )}
    </>
  );
  const factsContent = (
    <div className="grid gap-x-4 sm:grid-cols-2">
      {BOOK_FACTS.map(f => (
        <Checkbox key={f} className="!min-h-8 !gap-2" checked={look.facts.includes(f)}
          onChange={on => onChange({ facts: BOOK_FACTS.filter(x => (x === f ? on : look.facts.includes(x))) })}>
          {to(`objectStory.facts.${FACT_NAMES[f]}`)}
        </Checkbox>
      ))}
    </div>
  );
  const disclosure = (key: 'shows' | 'nights' | 'facts', label: string, summary: string, content: ReactNode) => {
    const panelId = `${id}-${key}`;
    return (
      <div className={section}>
        <button
          type="button"
          aria-expanded={open[key]}
          aria-controls={open[key] ? panelId : undefined}
          onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))}
          className="flex min-h-10 w-full min-w-0 items-center justify-between gap-3 rounded-lg text-left"
        >
          <span className="min-w-0 flex-1">
            <span className={`block text-[0.8125rem] font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{label}</span>
            {!open[key] && <span className={`mt-0.5 block truncate text-xs ${muted}`} title={summary}>{summary}</span>}
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${open[key] ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {open[key] && <div id={panelId} className="mt-3">{content}</div>}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="space-y-4">
        <Field label={t('books.look.layout')} hint={t(`books.layouts.${look.layout}Hint`)} onReset={reset('layout')}>
          <LayoutPicker value={look.layout} onChange={layout => onChange({ layout })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          {!chosen && (
            <Field label={t('books.fields.picturesPerObject')} htmlFor={`${id}-pictures`} onReset={reset('pictures')}>
              <Select id={`${id}-pictures`} value={String(look.pictures)} onChange={e => onChange({ pictures: Number(e.target.value) })}>
                {[...new Set([...PICTURES_PER_OBJECT, look.pictures])].map(n => (
                  <option key={n} value={n}>{n === 0 ? t('books.picturesPer.all') : n === 1 ? t('books.picturesPer.one') : t('books.picturesPer.upTo', { n })}</option>
                ))}
              </Select>
            </Field>
          )}
          {look.layout === 'details' && look.pictures !== 1 && (
            <Field label={t('books.fields.pictureLayout')} htmlFor={`${id}-arrange`} onReset={reset('arrange')}>
              <Select id={`${id}-arrange`} value={look.arrange} onChange={e => onChange({ arrange: e.target.value as BookLook['arrange'] })}>
                <option value="stacked">{t('books.pictureLayout.stacked')}</option>
                <option value="mosaic">{t('books.pictureLayout.mosaic')}</option>
              </Select>
            </Field>
          )}
        </div>
      </div>

      {collapsible ? disclosure('shows', t('books.look.shows'), showsSummary, showsContent) : (
        <div className={section}>
          <Field label={t('books.look.shows')} onReset={reset('captions', 'compare', 'opening', 'story', 'notes')}>{showsContent}</Field>
        </div>
      )}

      {collapsible ? disclosure('nights', t('books.look.nights'), nightsSummary, nightsContent) : (
        <div className={section}>
          <Field label={t('books.look.nights')} onReset={reset('nights', 'moon', 'weather')}>{nightsContent}</Field>
        </div>
      )}

      {collapsible ? disclosure('facts', t('books.look.facts'), factsSummary, factsContent) : (
        <div className={section}>
          <Field label={t('books.look.facts')} onReset={reset('facts')}>{factsContent}</Field>
        </div>
      )}
    </div>
  );
}
