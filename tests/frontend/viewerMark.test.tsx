// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { canMarkAsProcessed, canUnmarkAsProcessed } from '../../src/components/objectMedia/tileSizing';
import { useViewerMark, type ViewerMarkAction } from '../../src/components/lightbox/useViewerMark';
import type { MediaItem } from '../../src/lib/api/library';

vi.mock('../../src/components/ConfirmModal', () => ({
  ConfirmModal: ({ onConfirm }: { onConfirm: () => void }) => <button onClick={onConfirm}>confirm</button>,
}));

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18n.changeLanguage('en');
});
afterEach(() => { document.body.innerHTML = ''; });

describe('mark as processed in a viewer', () => {
  it('asks first, runs on confirm, and says why when the server refuses', async () => {
    const run = vi.fn().mockRejectedValue(new Error('Drive is read-only'));
    const flash = vi.fn();
    let latest!: ReturnType<typeof useViewerMark>;
    const action: ViewerMarkAction = { undo: false, run };
    function Probe() { latest = useViewerMark(action, flash); return latest.dialog; }
    const host = document.body.appendChild(document.createElement('div'));
    act(() => { createRoot(host).render(<Probe />); });

    act(() => latest.menuItems[0].onSelect?.());
    expect(latest.asking).toBe(true);
    expect(run).not.toHaveBeenCalled();
    await act(async () => { host.querySelector('button')?.click(); });
    expect(run).toHaveBeenCalledOnce();
    expect(flash).toHaveBeenCalledWith('Drive is read-only');
  });

  it('offers the move only where it can be done', () => {
    const item = (over: Partial<MediaItem>) => ({ kind: 'telescope', isImage: true, isFits: false, date: '2026-10-23', ...over }) as MediaItem;
    expect(canMarkAsProcessed(item({}))).toBe(true);
    expect(canMarkAsProcessed(item({ date: null }))).toBe(false);
    expect(canUnmarkAsProcessed(item({ kind: 'processed', recordId: 'r1' }))).toBe(true);
    expect(canUnmarkAsProcessed(item({ kind: 'processed' }))).toBe(false);
  });
});
