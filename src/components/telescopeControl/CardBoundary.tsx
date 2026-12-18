import { Component, type ErrorInfo, type ReactNode } from 'react';
import i18n from '../../i18n';

interface Props { children: ReactNode; }
interface State { failed: boolean; }

/**
 * Keeps one card that throws while drawing from taking the Control page with it. The bar (switcher, Stop all, Disconnect) sits outside
 * every boundary, so the telescope can still be stopped. Wrap the body of a tab, and key it by tab so changing tabs tries again.
 */
export class CardBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[CardBoundary]', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <p role="alert" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          {i18n.t('telescopeControl.cardError', { ns: 'settings' })}
        </p>
      );
    }
    return this.props.children;
  }
}
