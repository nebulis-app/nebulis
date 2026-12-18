import { useTranslation } from 'react-i18next';
import { MapPin, X } from 'lucide-react';
import { SiteManagerList } from './settings/SiteManagerList';
import { Modal } from './ui/Modal';

/**
 * Full location manager, reachable from the top-nav location menu ("Manage
 * locations...") without a detour through Settings. Same SiteManagerList
 * component Settings → Observing Sites renders inline, so
 * add/edit/delete/set-default/set-visible-sky behave identically everywhere.
 */
export function SiteManagerModal({ isDark, onClose, startAdding = false }: { isDark: boolean; onClose: () => void; startAdding?: boolean }) {
  const { t } = useTranslation('settings');
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('siteManager.modal.title')}
      className={`w-full max-w-lg max-h-[85vh] flex flex-col rounded-3xl border shadow-2xl ${
        isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
      }`}
    >
      <div className={`flex items-center justify-between p-5 border-b shrink-0 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-full ${isDark ? 'bg-teal-500/10' : 'bg-teal-50'}`}>
            <MapPin className="w-4 h-4 text-teal-500" />
          </div>
          <h3 className={`font-display font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {t('siteManager.modal.title')}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('visibleSky.close')}
          className={`p-2.5 rounded-xl transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
      <div className="p-5 overflow-y-auto">
        <SiteManagerList isDark={isDark} startAdding={startAdding} />
      </div>
    </Modal>
  );
}
