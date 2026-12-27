import { useEffect, useState, type ComponentProps } from 'react';
import { Sparkles } from 'lucide-react';

/** The server fetches a picture it has never shown from a sky survey, which can be slow or down for a moment. */
const RETRY_MS = 20_000;

/**
 * A catalog picture, or a plain tile while there is none: a failed one used to show the browser's broken-image mark. It is
 * asked for once more, since the first try of a picture nobody has opened before is the one most likely to fail.
 */
export function CatalogPicture(props: ComponentProps<'img'> & { src: string }) {
  // A different picture starts over.
  return <Picture key={props.src} {...props} />;
}

function Picture({ src, className = '', alt, ...rest }: ComponentProps<'img'> & { src: string }) {
  const [failures, setFailures] = useState(0);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaiting(false), RETRY_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  if (waiting || failures > 1) {
    return (
      <span role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} data-no-picture className={`grid place-items-center overflow-hidden bg-slate-800 text-slate-500 ${className}`}>
        <Sparkles className="h-2/5 max-h-10 min-h-3 w-2/5 max-w-10" aria-hidden="true" />
      </span>
    );
  }
  return (
    <img
      {...rest}
      src={failures > 0 ? `${src}${src.includes('?') ? '&' : '?'}retry=1` : src}
      alt={alt}
      className={className}
      onError={() => { setFailures(n => n + 1); setWaiting(failures === 0); }}
    />
  );
}
