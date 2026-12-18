import { Navigate, useLocation, useSearchParams } from 'react-router-dom';

/** `/shares` and `/shares?album=X` from before Albums became a tab of Library. */
export function LegacySharesRedirect() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  const album = params.get('album');
  return <Navigate to={album ? `/library/albums/${encodeURIComponent(album)}` : '/library/albums'} state={state} replace />;
}
