// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ImageEditorModal } from '../../src/components/ImageEditorModal';

/**
 * The save area's two shapes. A picture the server can address saves once and keeps
 * its own name; a picture it cannot address (the rare fallback) saves a copy, and
 * only that case shows a Title field. Pinned as static markup because the shape is
 * what matters, not the interaction.
 */

function render(node: ReactElement): string {
  return renderToStaticMarkup(
    <ThemeProvider>
      <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
    </ThemeProvider>,
  );
}

const base = {
  imageUrl: '/api/library/file?path=M42/Stacked_M42.jpg',
  imageName: 'Stacked_M42.jpg',
  objectId: 'M42',
  onClose: () => {},
  onSaved: () => {},
};

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('the image editor save area', () => {
  it('an overwrite-eligible picture offers one Save and no Title field', () => {
    const html = render(
      <ImageEditorModal
        {...base}
        date="2024-03-15"
        sourceKind="telescope"
        overwriteTarget={{ kind: 'telescope', path: 'M42/Stacked_M42.jpg' }}
      />,
    );
    // Exactly one save action, and its name is plain "Save".
    expect(html.match(/>Save</g)?.length).toBe(1);
    expect(html).not.toContain('Save a copy');
    expect(html).not.toContain('Save as new version');
    // No title field: an overwrite keeps the picture's own name.
    expect(html).not.toContain('aria-label="Title"');
    expect(html).toContain('Its earlier states stay in History.');
    // The retired default name is gone.
    expect(html).not.toContain('(edited)');
  });

  it('a picture with no overwrite target saves a copy, named by an optional blank title', () => {
    const html = render(
      <ImageEditorModal
        {...base}
        date={null}
        sourceKind="processed"
      />,
    );
    expect(html).toContain('Save a copy');
    expect(html).toContain('aria-label="Title"');
    // The apostrophe renders HTML-escaped, so the assertion stops before it.
    expect(html).toContain('Leave it blank to use the picture');
    // The copy path has no Save button of its own.
    expect(html).not.toContain('>Save<');
    expect(html).not.toContain('(edited)');
  });
});
