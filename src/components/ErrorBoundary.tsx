import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from '../i18n';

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
    if (this.state.error) {
      // Renders outside ThemeProvider (it wraps the app to catch provider-level
      // errors too), so it reads the theme class straight off <html> rather
      // than via useTheme().
      const isLight = document.documentElement.classList.contains('light');
      return (
        <div className={`min-h-screen flex items-center justify-center p-8 ${
          isLight ? 'bg-slate-50 text-slate-800' : 'bg-slate-950 text-slate-100'
        }`}>
          <div className="max-w-md text-center space-y-4">
            <p className="text-4xl">⚠</p>
            <h1 className="font-display text-xl font-bold">{i18n.t('errorBoundary.title', { ns: 'common' })}</h1>
            <p className={`text-sm ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
              {i18n.t('errorBoundary.description', { ns: 'common' })}
            </p>
            <pre className={`text-xs text-left rounded-lg p-4 overflow-auto max-h-40 text-rose-500 ${
              isLight ? 'bg-white border border-slate-200' : 'bg-slate-900'
            }`}>
              {this.state.error.message}
            </pre>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-action text-action-ink rounded-xl text-sm font-medium hover:bg-action-hover transition"
            >
              {i18n.t('errorBoundary.reloadPage', { ns: 'common' })}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
