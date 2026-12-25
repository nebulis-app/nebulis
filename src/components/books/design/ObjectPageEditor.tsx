import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import type { BookContent, BookDraft } from '../../../hooks/useBookContent';
import { lookOf, withObject, type BookDesign, type BookLook, type BookObjectDesign } from '../../../lib/bookDesign';
import { getInputClass } from '../../ui/formClasses';
import { Button } from '../../ui/Button';
import { useOpeningLine } from '../../../hooks/useOpeningLine';
import { Field } from './Field';
import { LookFields } from './LookFields';
import { ObjectPictures } from './ObjectPictures';

const without = <T,>(all: Record<string, T> | undefined, key: string): Record<string, T> => Object.fromEntries(Object.entries(all ?? {}).filter(([k]) => k !== key));

/** One object's own pages: its words, its pictures, and any of the book's choices made differently for it. */
export function ObjectPageEditor({ objectId, draft, design, content, onChange }: {
  objectId: string;
  draft: BookDraft;
  design: BookDesign;
  content: BookContent;
  onChange: (patch: Partial<BookDraft>) => void;
}) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const own: BookObjectDesign = design.objects[objectId] ?? {};
  const object = content.chapters.find(c => c.id === objectId);
  const line = useOpeningLine(object?.distanceLy, new Date().getFullYear());
  const look = lookOf(design, objectId);
  const set = (patch: BookObjectDesign, more: Partial<BookDraft> = {}) => onChange({ design: withObject(design, objectId, patch), ...more });
  const input = getInputClass(isDark);
  const print = content.pictures.get(objectId);
  const chosen = own.pictures === 0 && !!draft.objectPictureIds[objectId];

  /** Pictures by hand: the first is the main one, and the count no longer applies. */
  const choose = (ids: string[] | null) => set({ pictures: ids ? 0 : undefined }, {
    objectImageIds: ids ? { ...draft.objectImageIds, [objectId]: ids[0] } : without(draft.objectImageIds, objectId),
    objectPictureIds: ids ? { ...draft.objectPictureIds, [objectId]: ids } : without(draft.objectPictureIds, objectId),
  });

  return (
    <div className="space-y-5">
      <Field label={t('books.design.name')} htmlFor="object-name">
        <input id="object-name" className={input} maxLength={200} placeholder={object?.name ?? objectId} value={own.name ?? ''} onChange={e => set({ name: e.target.value || null })} />
      </Field>
      {look.opening && (
        <Field label={t('books.design.openingText')} htmlFor="object-opening">
          <textarea id="object-opening" rows={2} className={input} maxLength={600} placeholder={line ?? undefined} value={own.openingText ?? ''} onChange={e => set({ openingText: e.target.value || null })} />
        </Field>
      )}
      {look.story && (
        <Field label={t('books.design.storyText')} htmlFor="object-story" hint={own.storyText ? null : t('books.design.storyHint')}>
          <textarea id="object-story" rows={4} className={input} maxLength={20000} value={own.storyText ?? ''} onChange={e => set({ storyText: e.target.value || null })} />
        </Field>
      )}
      {look.layout !== 'words' && (
        <ObjectPictures
          key={objectId}
          objectId={objectId}
          design={design}
          paper={content.paper}
          printed={print?.main ? [print.main, ...print.extras] : []}
          all={content.allPictures.get(objectId) ?? []}
          chosen={chosen}
          onChoose={choose}
          onFrame={(id, frame) => set({ frames: frame ? { ...own.frames, [id]: frame } : without(own.frames, id) })}
          onCaption={(id, text) => set({ captionTexts: text ? { ...own.captionTexts, [id]: text } : without(own.captionTexts, id) })}
        />
      )}
      <LookFields
        id="object"
        look={look}
        own={own}
        chosen={chosen}
        onChange={(patch: Partial<BookLook>) => set(patch)}
        onReset={keys => set(Object.fromEntries(keys.map(k => [k, undefined])))}
      />
      {design.objects[objectId] && (
        <Button variant="ghost" size="sm" className="-ml-3" onClick={() => {
          onChange({
            design: { ...design, objects: without(design.objects, objectId) },
            ...(chosen ? { objectImageIds: without(draft.objectImageIds, objectId), objectPictureIds: without(draft.objectPictureIds, objectId) } : {}),
          });
        }}>{t('books.design.resetPage')}</Button>
      )}
    </div>
  );
}
