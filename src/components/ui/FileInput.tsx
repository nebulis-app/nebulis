/**
 * A file picker that looks like the rest of the app: a quiet secondary button and the chosen filename.
 * The native input stays behind it for the platform picker; pass `label` for the button and `ariaLabel`
 * for the hidden input's full description.
 */
import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from './Button';

interface FileInputProps {
  accept?: string;
  onFile: (file: File | undefined) => void;
  label: string;
  ariaLabel?: string;
  className?: string;
}

export function FileInput({ accept, onFile, label, ariaLabel, className = '' }: FileInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  return (
    <div className={`flex min-w-0 items-center gap-3 ${className}`.trim()}>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        aria-label={ariaLabel ?? label}
        className="sr-only"
        onChange={event => {
          const file = event.target.files?.[0];
          setName(file?.name ?? '');
          onFile(file);
        }}
      />
      <Button type="button" variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
        {label}
      </Button>
      <span className={`min-w-0 truncate text-xs ${name ? 'text-slate-300' : 'text-slate-500'}`} title={name || undefined}>
        {name}
      </span>
    </div>
  );
}
