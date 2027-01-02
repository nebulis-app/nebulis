import type { CSSProperties, ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Paper } from '../../lib/objectStory';
import { Tip } from '../ui/Tip';

/** Beside the steps (lg up) the page's width follows the height left for it under the preview's controls. */
const BESIDE = 'w-full max-w-[16rem] sm:max-w-[20rem] lg:w-[min(100%,calc((100vh_-_28rem)*var(--cover-ratio)))] lg:max-w-[24rem] xl:max-w-[25rem] 2xl:max-w-[26rem]';
/** In the review dialog the page takes the height left under the dialog's heading and strip. */
const LARGE = 'w-[min(100%,calc((100vh_-_19rem)*var(--cover-ratio)))]';

/**
 * Sizes one page of the book's preview to its place and holds its button: a corner button that opens the review dialog,
 * when `onEnlarge` is given. The page inside is drawn at the full width of this box.
 */
export function PreviewBox({ paper, large = false, onEnlarge, children }: { paper: Paper; large?: boolean; onEnlarge?: () => void; children: ReactNode }) {
  const { t } = useTranslation('catalogs');
  return (
    <div
      className={`relative mx-auto ${large ? LARGE : BESIDE}`}
      style={{ '--cover-ratio': paper.widthMm / paper.heightMm } as CSSProperties}
    >
      {children}
      {onEnlarge && (
        <div className="absolute right-2 top-2">
          <Tip text={t('books.pages.enlarge')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={onEnlarge}
              aria-label={t('books.pages.enlarge')}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm hover:bg-black/60"
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tip>
        </div>
      )}
    </div>
  );
}
