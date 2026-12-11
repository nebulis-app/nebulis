import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookImage, Loader2, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageTitleRow } from '../components/ui/PageTitleRow';
import { Button } from '../components/ui/Button';
import { BOOKS_QUERY_KEY, deleteBook, listBooks } from '../lib/api/books';
import { formatDate, formatNumber } from '../lib/formatLocale';

/** The saved books of objects, each one to change or print again (see pages/BookEditor.tsx and pages/print/BookPrint.tsx). */
export function BooksPage() {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const books = useQuery({ queryKey: BOOKS_QUERY_KEY, queryFn: listBooks });
  const remove = useMutation({
    mutationFn: deleteBook,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BOOKS_QUERY_KEY }),
  });
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const list = books.data ?? [];

  return (
    <div className="space-y-6">
      <PageTitleRow
        title={t('books.title')}
        isDark={isDark}
        back={{ to: '/catalogs', label: t('books.backToCatalogs') }}
        showStats={books.isSuccess && list.length > 0}
        stats={[{ value: formatNumber(list.length), label: t('books.count', { count: list.length }) }]}
        actions={isAdmin && (
          <Button onClick={() => navigate('/catalogs/books/new')}>
            <Plus className="h-4 w-4" />
            {t('books.new')}
          </Button>
        )}
      />

      {books.isLoading ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : list.length === 0 ? (
        <p className={`text-sm ${quiet}`}>{t('books.empty')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map(b => (
            <li key={b.id} className={`flex flex-col gap-3 rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
              <div className="flex items-start gap-3">
                <BookImage className={`mt-0.5 h-5 w-5 shrink-0 ${quiet}`} aria-hidden="true" />
                <div className="min-w-0">
                  <Link to={`/catalogs/books/${encodeURIComponent(b.id)}`} className="font-semibold hover:underline">{b.title}</Link>
                  {b.subtitle && <p className={`text-sm ${quiet}`}>{b.subtitle}</p>}
                  <p className={`mt-1 text-xs ${quiet}`}>
                    {t('books.objects', { count: b.objectIds.length })} · {t('books.changed', { date: formatDate(new Date(b.updatedAt), { day: 'numeric', month: 'short', year: 'numeric' }) })}
                  </p>
                </div>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => navigate(`/print/book/${encodeURIComponent(b.id)}`)}>
                  <Printer className="h-3.5 w-3.5" />
                  {t('books.print')}
                </Button>
                {isAdmin && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => navigate(`/catalogs/books/${encodeURIComponent(b.id)}`)}>
                      <Pencil className="h-3.5 w-3.5" />
                      {t('books.edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={remove.isPending}
                      onClick={() => { if (window.confirm(t('books.deleteConfirm', { title: b.title }))) remove.mutate(b.id); }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t('books.delete')}
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
