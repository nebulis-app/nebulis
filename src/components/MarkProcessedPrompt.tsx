import { useSyncExternalStore } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sparkles, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { setProcessingStatus } from '../lib/api/library';
import { dismissMarkProcessed, markProcessedOffer, subscribeMarkProcessed, type MarkProcessedOffer } from '../lib/markProcessedPrompt';
import type { AstroObject } from '../types';
import { Button } from './ui/Button';
import { buttonClass } from './ui/buttonClass';

/** Mounted once in the app shell. A corner card that blocks nothing; see lib/markProcessedPrompt.ts. */
export function MarkProcessedPrompt() {
  const offer = useSyncExternalStore(subscribeMarkProcessed, markProcessedOffer, () => null);
  // The live region is there before its text, so a screen reader announces the offer when it arrives.
  return (
    <div role="status" className="fixed z-40 bottom-4 left-4 right-4 sm:left-auto sm:w-[24rem] pointer-events-none">
      {offer && <OfferCard key={offer.objectId} offer={offer} />}
    </div>
  );
}

function OfferCard({ offer }: { offer: MarkProcessedOffer }) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();
  const mark = useMutation({
    mutationFn: () => setProcessingStatus(offer.objectId, 'processed'),
    onSuccess: () => {
      queryClient.setQueryData<AstroObject[]>(['library-objects'], old =>
        old?.map(o => (o.id === offer.objectId ? { ...o, processingStatus: 'processed' } : o)));
      void queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      dismissMarkProcessed();
    },
  });
  return (
    <div className={`pointer-events-auto rounded-2xl border p-4 shadow-xl ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
      <div className="flex items-start gap-3">
        <Sparkles aria-hidden className={`w-4 h-4 mt-0.5 shrink-0 ${isDark ? 'text-accent-400' : 'text-accent-600'}`} />
        <p className={`flex-1 min-w-0 text-[0.8125rem] ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
          {t('processedPrompt.message', { name: offer.name })}
        </p>
        <button
          type="button"
          onClick={dismissMarkProcessed}
          aria-label={t('processedPrompt.dismiss')}
          className={buttonClass('ghost', 'md', isDark, '-mt-2.5 -mr-2.5 w-10 !px-0')}
        >
          <X aria-hidden className="w-4 h-4" />
        </button>
      </div>
      {mark.isError && (
        <p className={`mt-2 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{t('processedPrompt.failed')}</p>
      )}
      <div className="mt-3 flex justify-end">
        <Button variant="quiet" onClick={() => mark.mutate()} disabled={mark.isPending}>
          {t('processedPrompt.confirm')}
        </Button>
      </div>
    </div>
  );
}
