import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { BookImage, Pencil, Printer, Trash2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useStoryPictures } from '../../hooks/useStoryPictures';
import { buttonClass } from '../ui/buttonClass';
import { AlbumMenu } from './AlbumMenu';
import { CoverImage } from './CoverImage';
import type { Book } from '../../lib/api/books';
import { getLibraryFileThumbnailUrl } from '../../lib/api/library';
import { pickStoryPicture } from '../../lib/objectStory';

/** A saved book, as a card among the albums. */
export function BookCard({ book, isAdmin, onDelete }: { book: Book; isAdmin: boolean; onDelete: () => void }) {
  const { t } = useTranslation('catalogs');
  const { t: tl } = useTranslation('library');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const { pictures } = useStoryPictures(book.coverObjectId);
  const cover = book.coverObjectId ? pickStoryPicture(pictures, null, book.coverImageId) : null;
  const id = encodeURIComponent(book.id);
  const edit = () => navigate(`/library/books/${id}`);

  const face = (
    <>
      <span className={`relative flex aspect-[4/3] items-center justify-center overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
        <span className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-accent-300 ring-1 ring-inset ring-accent-300/50" aria-hidden="true">
          <BookImage className="h-4 w-4" />
        </span>
        <CoverImage
          src={cover && (cover.kind === 'stack' ? getLibraryFileThumbnailUrl(cover.path, 600, 600) : cover.url)}
          fallback={<BookImage className="h-8 w-8 text-slate-500" aria-hidden="true" />}
        />
      </span>
      <span className="block space-y-1 px-4 pt-3">
        <span className={`block truncate font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{book.title}</span>
        <span className="block text-xs text-slate-500">{t('books.objects', { count: book.objectIds.length })}</span>
        {book.subtitle && <span className={`block truncate text-[0.8125rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{book.subtitle}</span>}
      </span>
    </>
  );

  return (
    <li className={`flex flex-col overflow-hidden rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      {isAdmin
        ? <button type="button" onClick={edit} className="group flex flex-1 flex-col justify-start text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500">{face}</button>
        : <div className="flex-1">{face}</div>}
      <div className="flex justify-end gap-2 p-4">
        <button type="button" className={buttonClass('secondary', 'md', isDark, 'min-w-0 flex-1')} onClick={() => navigate(`/print/book/${id}`)}>
          <Printer className="h-4 w-4" aria-hidden="true" /> {t('books.print')}
        </button>
        {isAdmin && (
          <AlbumMenu
            label={tl('sharing.albumActions', { title: book.title })}
            items={[
              { label: t('books.edit'), icon: <Pencil className="h-4 w-4" aria-hidden="true" />, onSelect: edit },
              { label: t('books.delete'), icon: <Trash2 className="h-4 w-4" aria-hidden="true" />, onSelect: onDelete, danger: true },
            ]}
          />
        )}
      </div>
    </li>
  );
}
