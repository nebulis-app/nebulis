import { useEffect, useRef } from 'react';

/** An <img> for a picture held in memory, which lets go of the old one as the next arrives. */
export function BlobImage({ blob, alt, className, style }: { blob: Blob | null; alt: string; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current;
    if (!img || !blob) return;
    const url = URL.createObjectURL(blob);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <img ref={ref} alt={alt} hidden={!blob} draggable={false} className={className} style={style} />;
}
