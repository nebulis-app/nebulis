import { describe, expect, it } from 'vitest';
import { buttonClass, type ButtonVariant } from '../../src/components/ui/buttonClass';

/** docs/DESIGN.md, "Buttons that are off": the colors change, the button is never faded. */
describe('buttonClass when the button is off', () => {
  const variants: ButtonVariant[] = ['primary', 'quiet', 'secondary', 'ghost', 'danger'];
  for (const variant of variants) {
    for (const isDark of [true, false]) {
      it(`${variant} changes color and does not fade (${isDark ? 'dark' : 'light'})`, () => {
        const classes = buttonClass(variant, 'md', isDark).split(' ');
        expect(classes.filter(c => c.startsWith('disabled:opacity-'))).toEqual([]);
        expect(classes.filter(c => c.startsWith('disabled:text-'))).toHaveLength(1);
        expect(classes.filter(c => c.startsWith('disabled:bg-'))).toHaveLength(1);
      });
    }
  }
});
