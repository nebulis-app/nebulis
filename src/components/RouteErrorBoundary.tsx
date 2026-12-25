import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import i18n from '../i18n';
import { PageFileError } from '../lib/chunkReload';
import { usePageFileRetry } from '../hooks/usePageFileRetry';

interface Props {
  children: ReactNode;
  /** The boundary clears itself when this changes, so leaving the broken page is enough to recover. */
  resetKey: string;
}

interface State {
  error: Error | null;
}

class Boundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[RouteErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error instanceof PageFileError) return <PageFileFallback error={error} />;
    return <Fallback detail={error.message} onRetry={() => this.setState({ error: null })} />;
  }
}

interface FallbackProps {
  detail: string | null;
  onRetry: () => void;
  busy?: boolean;
  unreachable?: boolean;
}

function Fallback({ detail, onRetry, busy = false, unreachable = false }: FallbackProps) {
  const isLight = document.documentElement.classList.contains('light');
  const t = (key: string) => i18n.t(key, { ns: 'common' });
  return (
    <div role="alert" className="flex items-center justify-center p-8 min-h-[50vh]">
      <div className="max-w-md text-center space-y-4">
        <h1 className={`font-display text-xl font-bold ${isLight ? 'text-slate-800' : 'text-slate-100'}`}>
          {t(unreachable ? 'connectionError.title' : 'routeError.title')}
        </h1>
        <p className={`text-sm ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
          {t(unreachable ? 'connectionError.message' : 'routeError.description')}
        </p>
        {detail && (
          <pre className={`text-xs text-left rounded-lg p-4 overflow-auto max-h-40 text-rose-500 ${
            isLight ? 'bg-white border border-slate-200' : 'bg-slate-900'
          }`}>
            {detail}
          </pre>
        )}
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onRetry}
            disabled={busy}
            className="px-4 py-2 bg-action text-action-ink rounded-xl text-sm font-medium hover:bg-action-hover transition"
          >
            {t('routeError.tryAgain')}
          </button>
          <Link
            to="/library"
            className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
              isLight ? 'text-slate-800 border border-slate-300 hover:bg-slate-100' : 'text-slate-100 border border-slate-700 hover:bg-slate-800'
            }`}
          >
            {t('routeError.backToLibrary')}
          </Link>
        </div>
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
      onRetry={() => { void retry(); }}
    />
  );
}

/**
 * Catches a render crash inside one page so the navigation stays on screen. The app-level ErrorBoundary replaces the
 * whole window and its only exit is a reload, which reproduces a deterministic crash.
 */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  return <Boundary resetKey={pathname + search}>{children}</Boundary>;
}
