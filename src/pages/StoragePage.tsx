import { Navigate } from 'react-router-dom';
import { StorageDashboard } from '../components/StorageDashboard';
import { useAuth } from '../contexts/AuthContext';

/** Admins have storage in Settings, with everything that changes it. That page is not open to a viewer, who gets the figures here. */
export function StoragePage() {
  const { isAdmin } = useAuth();
  return isAdmin ? <Navigate to="/settings?tab=storage" replace /> : <StorageDashboard />;
}
