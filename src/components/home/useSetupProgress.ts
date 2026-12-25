import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAllTelescopeStatus } from '../../lib/api/telescopes';
import { getLibraryObjects } from '../../lib/api/library';
import { getLinkedSources } from '../../lib/api/librarySources';
import { setUiSetting } from '../../lib/uiSettings';

const HIDDEN_KEY = 'nebulis-setup-hidden';

function readHidden(): boolean {
  try { return localStorage.getItem(HIDDEN_KEY) === '1'; } catch { return false; }
}

export interface SetupProgress {
  /** Whether the setup card is on Home: only while a step an administrator skipped is still open. */
  visible: boolean;
  locationDone: boolean;
  /** A telescope, a linked folder, or pictures that got here some other way. */
  sourceDone: boolean;
  hide: () => void;
}

/** What the setup wizard left open. `locationDone` is null until the location is known; nothing is claimed before that. */
export function useSetupProgress(isAdmin: boolean, locationDone: boolean | null): SetupProgress {
  const [hidden, setHidden] = useState(readHidden);
  const wanted = isAdmin && !hidden;

  // Same key as the app shell, so this reads its cache.
  const telescopes = useQuery({ queryKey: ['telescope-status-all'], queryFn: getAllTelescopeStatus, staleTime: 25_000, enabled: wanted });
  const noTelescope = telescopes.data?.length === 0;
  // Nearly everyone has a telescope, so the library and the linked folders are only asked about when there is none.
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000, enabled: wanted && noTelescope });
  const sources = useQuery({ queryKey: ['linked-sources'], queryFn: getLinkedSources, staleTime: 15_000, enabled: wanted && noTelescope });

  const sourceDone = (telescopes.data?.length ?? 0) > 0 || (objects.data?.length ?? 0) > 0 || (sources.data?.length ?? 0) > 0;
  const sourceKnown = sourceDone || (noTelescope && objects.isSuccess && sources.isSuccess);

  return {
    visible: wanted && locationDone !== null && sourceKnown && !(locationDone && sourceDone),
    locationDone: locationDone === true,
    sourceDone,
    hide: () => { setUiSetting(HIDDEN_KEY, '1'); setHidden(true); },
  };
}
