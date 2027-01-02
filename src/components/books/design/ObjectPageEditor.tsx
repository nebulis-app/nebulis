import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import type { BookContent, BookDraft } from '../../../hooks/useBookContent';
import { lookOf, withObject, type BookDesign, type BookLook, type BookObjectDesign } from '../../../lib/bookDesign';
import { getInputClass } from '../../ui/formClasses';
import { Button } from '../../ui/Button';
import { useOpeningLine } from '../../../hooks/useOpeningLine';
import { useObjectStory } from '../../../hooks/useObjectStory';
import { Field } from './Field';
import { LookFields } from './LookFields';
import { ObjectPictures } from './ObjectPictures';
import { TextEditModal } from './TextEditModal';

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
  const story = useObjectStory(objectId);
  const look = lookOf(design, objectId);
  const set = (patch: BookObjectDesign, more: Partial<BookDraft> = {}) => onChange({ design: withObject(design, objectId, patch), ...more });
  const input = getInputClass(isDark);
  const print = content.pictures.get(objectId);
  const chosen = own.pictures === 0 && !!draft.objectPictureIds[objectId];
  const [editing, setEditing] = useState<'opening' | 'story' | null>(null);
  const opening = own.openingText || line || '';
  const storyText = own.storyText || story.about || '';
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const preview = (text: string) => (
    <p className={`line-clamp-3 min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed ${text ? (isDark ? 'text-slate-200' : 'text-slate-700') : quiet}`}>{text}</p>
  );
  const saveText = (text: string) => {
    const fallback = editing === 'opening' ? line ?? '' : story.about ?? '';
    const value = text.trim() === '' || text === fallback ? null : text;
    if (editing === 'opening') {
      if (value !== (own.openingText ?? null)) set({ openingText: value });
    } else if (value !== (own.storyText ?? null)) {
      set({ storyText: value });
    }
    setEditing(null);
  };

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
        <Field label={t('books.design.openingText')}>
          <div className="flex items-start gap-3">
            {preview(opening)}
            <Button aria-label={`${t('books.edit')} ${t('books.design.openingText')}`} variant="secondary" size="sm" onClick={() => setEditing('opening')}>{t('books.edit')}</Button>
          </div>
        </Field>
      )}
      {look.story && (
        <Field label={t('books.design.storyText')}>
          <div className="flex items-start gap-3">
            {preview(storyText)}
            <Button aria-label={`${t('books.edit')} ${t('books.design.storyText')}`} variant="secondary" size="sm" onClick={() => setEditing('story')}>{t('books.edit')}</Button>
          </div>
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
      {editing && (
        <TextEditModal
          title={editing === 'opening' ? t('books.design.openingText') : t('books.design.storyText')}
          initial={editing === 'opening' ? opening : storyText}
          hint={editing === 'story' ? t('books.design.storyHint') : null}
          note={t('books.design.objectOnly')}
          maxLength={editing === 'opening' ? 600 : 20000}
          rows={editing === 'opening' ? 3 : 12}
          saveLabel={t('books.save')}
          onSave={saveText}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}
