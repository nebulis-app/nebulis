import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles, Undo2 } from 'lucide-react';
import { ConfirmModal } from '../ConfirmModal';
import type { LightboxMenuItem } from './LightboxMenu';

/** Moving the picture on screen into the processed set, or back out of it. */
export interface ViewerMarkAction {
  /** True when the picture is already processed, so the action moves it back to its night. */
  undo: boolean;
  /** Rejects when the server did not take it. */
  run: () => Promise<unknown>;
}

/** The viewer's menu entry and confirmation for that move. The viewer owns the dialog, so it can stop its own keys
 *  while the question is up: pass `asking` to `useLightboxKeys`' `suspended`. */
export function useViewerMark(action: ViewerMarkAction | null, flash: (message: string) => void) {
  const { t } = useTranslation('library');
  // The action as it was when asked: paging or a refetch cannot change what is confirmed.
  const [pending, setPending] = useState<ViewerMarkAction | null>(null);

  const menuItems: LightboxMenuItem[] = action
    ? [{
      key: 'mark',
      label: t(action.undo ? 'objectMedia.tile.markUnprocessed' : 'objectMedia.tile.markProcessed'),
      icon: action.undo ? <Undo2 className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />,
      onSelect: () => setPending(action),
    }]
    : [];

  const confirm = () => {
    if (!pending) return;
    setPending(null);
    pending.run().catch((err: unknown) => flash(err instanceof Error ? err.message
      : t(pending.undo ? 'objectMedia.tile.markUnprocessedFailed' : 'objectMedia.tile.markProcessedFailed')));
  };

  const dialog = pending ? (
    <ConfirmModal
      title={t(pending.undo ? 'objectMedia.tile.markUnprocessedTitle' : 'objectMedia.tile.markProcessedTitle')}
      message={t(pending.undo ? 'objectMedia.tile.markUnprocessedMessage' : 'objectMedia.tile.markProcessedMessage')}
      confirmLabel={t(pending.undo ? 'objectMedia.tile.markUnprocessed' : 'objectMedia.tile.markProcessed')}
      onCancel={() => setPending(null)}
      onConfirm={confirm}
    />
  ) : null;

  return { menuItems, dialog, asking: !!pending };
}
