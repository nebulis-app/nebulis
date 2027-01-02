import { useTranslation } from 'react-i18next';

/**
 * Says that the picture under it is a catalog photo, not one the user took. Only for pages about the user's own work
 * (an object's page, the Retrospective, a book); the Library, Planner and Explore show catalog photos as a matter of course.
 */
export function ReferenceLabel({ className = '' }: { className?: string }) {
  const { t } = useTranslation('common');
  return (
    <span data-reference-picture className={`max-w-full truncate rounded-full bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-white ring-1 ring-inset ring-white/15 print:!text-white ${className}`}>
      {t('referencePicture')}
    </span>
  );
}
