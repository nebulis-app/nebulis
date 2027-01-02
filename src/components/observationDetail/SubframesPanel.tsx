import { Tip } from '../ui/Tip';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import { NightFrameReview } from '../frameReview/NightFrameReview';
import { useTheme } from '../../hooks/useTheme';
import type { SessionFile } from '../../types';

/** The observation page's Subframes tab: the same night tools the object page shows (NightFrameReview), or,
 *  before any frame is in the library, a way to fetch them. */
export function SubframesPanel({
  objectId,
  objectName,
  date,
  subFrames,
  isAdmin,
  telescopeOnline,
  onOpenSync,
  onFramesDeleted,
  onStack = null,
  onExport = null,
  status,
}: {
  objectId: string;
  objectName: string;
  date: string;
  subFrames: SessionFile[];
  isAdmin: boolean;
  telescopeOnline: boolean;
  onOpenSync: () => void;
  /** Called after frames were deleted, so the page refreshes its counts. */
  onFramesDeleted: () => void;
  /** Opens the Stack dialog on this night. Null for a viewer and for targets that cannot be stacked. */
  onStack?: (() => void) | null;
  /** Export for stacking, offered in the list when stacking in Nebulis is off. */
  onExport?: (() => void) | null;
  /** The night's stacking progress, shown inside the list's card. */
  status?: ReactNode;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');

  return (
    <div className={`rounded-2xl border min-w-0 flex flex-col ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
      {subFrames.length > 0 ? (
        <div className="p-3">
          <NightFrameReview
            key={date}
            objectId={objectId}
            objectName={objectName}
            date={date}
            isAdmin={isAdmin}
            onFramesDeleted={onFramesDeleted}
            onStack={onStack ?? undefined}
            onExportForStacking={onExport ?? undefined}
            status={status}
          />
        </div>
      ) : (
        <>
          {isAdmin && (
            <div className={`flex items-center justify-end p-4 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <Tip
                text={telescopeOnline
                  ? t('observationDetail.subframesPanel.downloadFromTelescopeTitle')
                  : t('observationDetail.subframesPanel.telescopeOfflineTitle')}
                describe={false}
                className="inline-flex"
              >
                <button
                  type="button"
                  onClick={onOpenSync}
                  disabled={!telescopeOnline}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition disabled:cursor-not-allowed ${
                    !telescopeOnline
                      ? isDark ? 'border-slate-800 text-slate-600' : 'border-slate-200 text-slate-300'
                      : isDark
                        ? 'border-slate-700 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                        : 'border-slate-200 text-slate-500 hover:text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Download className="w-3.5 h-3.5" />
                  {t('observationDetail.subframesPanel.syncSubs')}
                </button>
              </Tip>
            </div>
          )}
          <div className={`p-8 text-center ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>
            {t('observationDetail.subframesPanel.empty')}
          </div>
        </>
      )}
    </div>
  );
}
