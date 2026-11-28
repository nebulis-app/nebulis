import { describe, it, expect } from 'vitest';
import { pictureVersion, slideImageUrl } from '../../src/components/gallery/galleryUtils';

/**
 * A URL the client builds for a picture must carry the stamp the server put on the
 * picture's own URLs: the picture routes are cached for hours and the image editor
 * saves over the file under the same path, so an unstamped slide kept the old pixels.
 */
describe('client-built picture URLs carry the server stamp', () => {
  it('reads the stamp off a server URL, and answers null when there is none', () => {
    expect(pictureVersion('/api/v1/library/file?path=M45%2Fa.jpg&v=1795704026267')).toBe('1795704026267');
    expect(pictureVersion('/api/v1/library/file?path=M45%2Fa.jpg')).toBeNull();
    expect(pictureVersion('/api/v1/library/file')).toBeNull();
  });

  it('moves the slideshow URL when the picture is saved over', () => {
    const before = slideImageUrl({ path: 'M45/a.jpg', downloadUrl: '/api/v1/library/file?path=M45%2Fa.jpg&v=1' });
    const after = slideImageUrl({ path: 'M45/a.jpg', downloadUrl: '/api/v1/library/file?path=M45%2Fa.jpg&v=2' });
    expect(after).not.toBe(before);
    expect(after).toContain('path=M45%2Fa.jpg');
    expect(after).toMatch(/&v=2$/);
  });

  it('leaves an unstamped picture as it was', () => {
    expect(slideImageUrl({ path: 'M45/a.jpg', downloadUrl: '/api/v1/library/file?path=M45%2Fa.jpg' })).not.toContain('v=');
  });
});
