import { Tip } from './ui/Tip';
import { useTranslation } from 'react-i18next';

export const IOS_APP_URL = 'https://apps.apple.com/us/app/nebulis/id6769902885';
export const ANDROID_APP_URL = 'https://play.google.com/store/apps/details?id=com.nebulis.app';

export function AppleGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

export function PlayGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594zM1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924zm12.207 10.065l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973zm0 2.067l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z" />
    </svg>
  );
}

/**
 * Two store links (App Store, Google Play). `iconOnly` renders compact 32px
 * square buttons for use beside a menu row; otherwise labeled pills.
 */
export function StoreLinks({ iconOnly = false, buttonClass = '' }: { iconOnly?: boolean; buttonClass?: string }) {
  const { t } = useTranslation('common');
  const items = [
    { href: IOS_APP_URL, label: 'App Store', title: t('mobileMenu.downloadOnAppStore'), Glyph: AppleGlyph },
    { href: ANDROID_APP_URL, label: 'Google Play', title: t('mobileMenu.getItOnGooglePlay'), Glyph: PlayGlyph },
  ];
  return (
    <>
      {items.map(({ href, label, title, Glyph }) => iconOnly ? (
        <Tip key={href} text={title} describe={false} className="inline-flex">
          <a href={href} target="_blank" rel="noreferrer" aria-label={title} className={buttonClass}>
            <Glyph className="w-4 h-4 shrink-0" />
          </a>
        </Tip>
      ) : (
        <a key={href} href={href} target="_blank" rel="noreferrer" aria-label={title} className={buttonClass}>
          <Glyph className="w-4 h-4 shrink-0" />
          <span>{label}</span>
        </a>
      ))}
    </>
  );
}
