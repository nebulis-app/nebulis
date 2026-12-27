// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { shareBlob } from '../../src/components/lightbox/shareImage';

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
const png = async () => new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });

function setNavigator(over: { share?: unknown; canShare?: unknown; clipboard?: unknown }) {
  for (const [key, value] of Object.entries(over)) {
    Object.defineProperty(navigator, key, { value, configurable: true, writable: true });
  }
}

/** Sharing a picture with its rings drawn in: the share sheet first, then the clipboard. */
describe('shareBlob', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('ClipboardItem', class { constructor(public items: Record<string, Blob>) {} });
    setNavigator({ canShare: () => true, share: vi.fn(async () => {}), clipboard: { write: vi.fn(async () => {}) } });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('shares in the same tick it is called', async () => {
    const pending = shareBlob(jpeg(), 'a.jpg', 'A');
    expect(navigator.share).toHaveBeenCalledTimes(1);
    expect(await pending).toBe('shared');
  });

  it('treats dismissing the share sheet as a cancel and copies nothing', async () => {
    setNavigator({ share: vi.fn(async () => { throw new DOMException('dismissed', 'AbortError'); }) });
    expect(await shareBlob(jpeg(), 'a.jpg', 'A', png)).toBe('cancelled');
    expect(navigator.clipboard.write).not.toHaveBeenCalled();
  });

  it('copies the picture as PNG when the share sheet refuses', async () => {
    setNavigator({ share: vi.fn(async () => { throw new DOMException('no gesture', 'NotAllowedError'); }) });
    expect(await shareBlob(jpeg(), 'a.jpg', 'A', png)).toBe('copied-image');
  });

  it('fails when there is neither a share sheet nor a clipboard', async () => {
    setNavigator({ canShare: undefined, clipboard: undefined });
    expect(await shareBlob(jpeg(), 'a.jpg', 'A', png)).toBe('failed');
  });
});
