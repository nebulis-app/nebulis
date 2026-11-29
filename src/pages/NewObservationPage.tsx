import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../hooks/useTheme';
import { PageHeader } from '../components/ui/PageHeader';
import { NewObservationForm } from '../components/observations/NewObservationForm';

export function NewObservationPage() {
  const { isDark } = useTheme();
  const { t } = useTranslation('observations');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Pre-fill from query params (e.g. coming from ObjectDetail)
  const prefilledObjectId = searchParams.get('objectId') || '';
  const prefilledObjectName = searchParams.get('objectName') || '';

  const cardBg = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';

  return (
    <div className="max-w-2xl mx-auto space-y-8">
      <PageHeader
        title={t('newObservationPage.title')}
        subtitle={t('newObservationPage.subtitle')}
        back={{
          to: prefilledObjectId ? `/object/${encodeURIComponent(prefilledObjectId)}` : '/',
          label: prefilledObjectId ? t('newObservationPage.backToObject', { name: prefilledObjectName || prefilledObjectId }) : t('newObservationPage.backToLibrary'),
        }}
      />

      <div className={`rounded-2xl border p-6 ${cardBg}`}>
        <NewObservationForm
          prefilledObjectId={prefilledObjectId}
          prefilledObjectName={prefilledObjectName}
          onSuccess={result =>
            navigate(`/observations/${encodeURIComponent(result.objectId)}/${encodeURIComponent(result.date)}`)
          }
        />
      </div>
    </div>
  );
}
