import { useEffect, useState } from 'react';
import { PLANNER_PREFERENCES_EVENT, readPlannerPreferences, type PlannerPreferences } from '../lib/plannerPreferences';
import { UI_SETTINGS_HYDRATED_EVENT } from '../lib/uiSettings';

/** The user's planner preferences (Settings → Planner), following a change made in Settings or loaded from the server. */
export function usePlannerPreferences(): PlannerPreferences {
  const [prefs, setPrefs] = useState(readPlannerPreferences);
  useEffect(() => {
    const reread = () => setPrefs(readPlannerPreferences());
    window.addEventListener(PLANNER_PREFERENCES_EVENT, reread);
    window.addEventListener(UI_SETTINGS_HYDRATED_EVENT, reread);
    return () => {
      window.removeEventListener(PLANNER_PREFERENCES_EVENT, reread);
      window.removeEventListener(UI_SETTINGS_HYDRATED_EVENT, reread);
    };
  }, []);
  return prefs;
}
