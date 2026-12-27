import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { choiceSelected } from '../../filters/selection';
import { Checkbox } from '../../ui/Checkbox';
import { Select } from '../../ui/Select';
import { BOOK_FACTS, BOOK_NIGHTS, BOOK_OBJECT_LAYOUTS, type BookLook } from '../../../lib/bookDesign';
import { Field } from './Field';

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
export function LookFields({ id, look, own, chosen = false, onChange, onReset }: {
  id: string;
  look: BookLook;
  own: Partial<BookLook> | null;
  chosen?: boolean;
  onChange: (patch: Partial<BookLook>) => void;
  onReset?: (keys: (keyof BookLook)[]) => void;
}) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const { isDark } = useTheme();
  const reset = (...keys: (keyof BookLook)[]) => (onReset && own && keys.some(k => own[k] !== undefined) ? () => onReset(keys) : null);
  const chip = (on: boolean) => `min-h-9 rounded-full px-3 text-xs font-medium ${on ? choiceSelected(isDark) : isDark ? 'text-slate-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-100'}`;
  const box = (key: 'captions' | 'compare' | 'opening' | 'story' | 'notes' | 'moon' | 'weather') => (
    <Checkbox key={key} className="!min-h-8 !gap-2" checked={look[key]} onChange={on => onChange({ [key]: on })}>{t(`books.look.${key}`)}</Checkbox>
  );

  return (
    <div className="space-y-5">
      <Field label={t('books.look.layout')} hint={t(`books.layouts.${look.layout}Hint`)} onReset={reset('layout')}>
        <div className="flex flex-wrap gap-2">
          {BOOK_OBJECT_LAYOUTS.map(l => (
            <button key={l} type="button" aria-pressed={look.layout === l} className={chip(look.layout === l)} onClick={() => onChange({ layout: l })}>{t(`books.layouts.${l}`)}</button>
          ))}
        </div>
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

      <Field label={t('books.look.shows')} onReset={reset('captions', 'compare', 'opening', 'story', 'notes')}>
        <div className="grid gap-x-4 sm:grid-cols-2">{(['opening', 'story', 'notes', 'captions', 'compare'] as const).map(box)}</div>
      </Field>

      <Field label={t('books.look.nights')} onReset={reset('nights', 'moon', 'weather')}>
        <div className="flex flex-wrap gap-2">
          {BOOK_NIGHTS.map(n => (
            <button key={n} type="button" aria-pressed={look.nights === n} className={chip(look.nights === n)} onClick={() => onChange({ nights: n })}>{t(`books.nights.${n}`)}</button>
          ))}
        </div>
        {(look.nights === 'list' || look.nights === 'chart') && (
          <div className="mt-2 flex flex-wrap gap-x-5">{box('moon')}{look.nights === 'list' && box('weather')}</div>
        )}
      </Field>

      <Field label={t('books.look.facts')} onReset={reset('facts')}>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {BOOK_FACTS.map(f => (
            <Checkbox key={f} className="!min-h-8 !gap-2" checked={look.facts.includes(f)}
              onChange={on => onChange({ facts: BOOK_FACTS.filter(x => (x === f ? on : look.facts.includes(x))) })}>
              {to(`objectStory.facts.${FACT_NAMES[f]}`)}
            </Checkbox>
          ))}
        </div>
      </Field>
    </div>
  );
}
