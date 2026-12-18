import { useTranslation } from 'react-i18next';
import { WifiOff } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';

/**
 * Shown when the initial /auth/status check fails and there is no stored
 * token to fall back on. Without this gate, App.tsx's showLogin/showOnboarding
 * both stay false (authStatus is undefined), so the full SPA rendered behind
 * a server that isn't answering yet, with every request failing silently and
 * no way to sign in.
 */
export function ConnectionErrorScreen({ onRetry }: { onRetry: () => void }) {
  const { isDark } = useTheme();
  const { t } = useTranslation('common');
  const card = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';

  return (
    <Modal
      isOpen
      onClose={() => {}}
      title={t('connectionError.title')}
      className={`w-full max-w-sm rounded-3xl border shadow-2xl p-8 text-center ${card}`}
    >
      <div className="flex flex-col items-center">
        <div className={`mb-4 p-3 rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
          <WifiOff className={`w-6 h-6 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
        </div>
        <h1 className={`font-display text-xl font-bold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          {t('connectionError.heading')}
        </h1>
        <p className={`text-sm mt-2 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('connectionError.message')}
        </p>
        <Button onClick={onRetry} className="mt-6 w-full">
          {t('connectionError.retry')}
        </Button>
      </div>
    </Modal>
  );
}
