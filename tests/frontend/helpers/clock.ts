import { beforeAll, afterAll } from 'vitest';

/**
 * Clock times follow the browser's locale. A spec that pins "18:06" calls this to run as a 24 hour browser. It is set
 * before each file's tests, not at import, so the app's own language detection is left alone.
 */
export function runAs24HourBrowser(): void {
  let original: PropertyDescriptor | undefined;
  beforeAll(() => {
    original = Object.getOwnPropertyDescriptor(navigator, 'language');
    Object.defineProperty(navigator, 'language', { value: 'en-GB', configurable: true });
  });
  afterAll(() => {
    if (original) Object.defineProperty(navigator, 'language', original);
    else delete (navigator as { language?: string }).language;
  });
}
