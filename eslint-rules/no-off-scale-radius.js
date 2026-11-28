/**
 * Holds the radius scale from the design reference: 8 (`rounded-lg`), 12 (`rounded-xl`),
 * 16 (`rounded-2xl`), 24 (`rounded-3xl`) and full. Bare `rounded` (4px), `rounded-md` (6px),
 * `rounded-sm` (2px) and arbitrary `rounded-[..]` values are a fourth, fifth and sixth step the design
 * does not have; they are why one page's buttons are 6px and the next one's are 12.
 *
 * A mark that really is smaller than a control (a chart swatch, a drag handle, a progress bar a few
 * pixels tall) keeps the odd radius with
 * `// eslint-disable-next-line local/no-off-scale-radius -- <why>`.
 */

const OFF_SCALE = /(?<![\w-])rounded(?:-(?:sm|md)|-\[[^\]\s]+\])?(?![\w-])/;
// `rounded` alone also appears as a prop name or a word in prose; only a class-like string is checked.
const CLASS_HINT = /\b(?:flex|grid|block|inline|absolute|relative|bg-|text-|border|ring|px-|py-|p-|h-|w-|overflow|shrink|items-)/;

function offScaleToken(text) {
  if (!CLASS_HINT.test(text)) return null;
  const m = OFF_SCALE.exec(text);
  return m ? m[0] : null;
}

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Keep corner radii on the design scale (8, 12, 16, 24, full)' },
    schema: [],
    messages: {
      offScale: '`{{token}}` is not on the radius scale. Buttons and inputs use rounded-xl, cards rounded-2xl, small controls rounded-lg, heroes and modals rounded-3xl, chips and dots rounded-full.',
    },
  },
  create(context) {
    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        const token = offScaleToken(node.value);
        if (token) context.report({ node, messageId: 'offScale', data: { token } });
      },
      TemplateElement(node) {
        const token = offScaleToken(node.value.raw);
        if (token) context.report({ node, messageId: 'offScale', data: { token } });
      },
    };
  },
};
