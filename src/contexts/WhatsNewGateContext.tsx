import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

/**
 * Holds other notices that open by themselves (Control's intro, the library layout question) until the auto "What's new"
 * popup is out of the way, so they never stack. `settled` starts false and flips to true exactly once, either because
 * there was nothing to show or because the user dismissed it. The guided tour is not one of them: it only starts when
 * someone asks for it.
 */
interface WhatsNewGateValue {
  settled: boolean;
  markSettled: () => void;
}

const WhatsNewGateContext = createContext<WhatsNewGateValue | null>(null);

export function WhatsNewGateProvider({ children }: { children: ReactNode }) {
  const [settled, setSettled] = useState(false);
  const settledRef = useRef(false);

  const markSettled = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    setSettled(true);
  };

  const value = useMemo<WhatsNewGateValue>(() => ({ settled, markSettled }), [settled]);

  return <WhatsNewGateContext.Provider value={value}>{children}</WhatsNewGateContext.Provider>;
}

export function useWhatsNewGate(): WhatsNewGateValue {
  const ctx = useContext(WhatsNewGateContext);
  if (!ctx) throw new Error('useWhatsNewGate must be used within a WhatsNewGateProvider');
  return ctx;
}
