import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from '../i18n';
import { PageFileError } from '../lib/chunkReload';
import { usePageFileRetry } from '../hooks/usePageFileRetry';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof PageFileError) return <PageFileFallback error={error} />;
    return <Fallback detail={error.message} onReload={() => window.location.reload()} />;
  }
}

interface FallbackProps {
  detail: string | null;
  onReload: () => void;
  busy?: boolean;
  unreachable?: boolean;
}

// Renders outside ThemeProvider (the boundary wraps the app to catch
// provider-level errors too), so it reads the theme class straight off <html>
// rather than via useTheme().
function Fallback({ detail, onReload, busy = false, unreachable = false }: FallbackProps) {
  const isLight = document.documentElement.classList.contains('light');
  const t = (key: string) => i18n.t(key, { ns: 'common' });
  return (
    <div className={`min-h-screen flex items-center justify-center p-8 ${
      isLight ? 'bg-slate-50 text-slate-800' : 'bg-slate-950 text-slate-100'
    }`}>
      <div className="max-w-md text-center space-y-4">
        <p className="text-4xl">⚠</p>
        <h1 className="font-display text-xl font-bold">
          {t(unreachable ? 'connectionError.title' : 'errorBoundary.title')}
        </h1>
        <p className={`text-sm ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
          {t(unreachable ? 'connectionError.message' : 'errorBoundary.description')}
        </p>
        {detail && (
          <pre className={`text-xs text-left rounded-lg p-4 overflow-auto max-h-40 text-rose-500 ${
            isLight ? 'bg-white border border-slate-200' : 'bg-slate-900'
          }`}>
            {detail}
          </pre>
        )}
        <button
          onClick={onReload}
          disabled={busy}
          className="px-4 py-2 bg-action text-action-ink rounded-xl text-sm font-medium hover:bg-action-hover transition"
        >
          {t('errorBoundary.reloadPage')}
        </button>
      </div>
    </div>
  );
}

function PageFileFallback({ error }: { error: PageFileError }) {
  const { reachable, checking, retry } = usePageFileRetry();
  return (
    <Fallback
      detail={reachable ? error.message : null}
      unreachable={reachable === false}
      busy={checking}
      onReload={() => { void retry(); }}
    />
  );
}
