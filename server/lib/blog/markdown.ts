/**
 * Markdown to HTML for blog posts, with `marked`. A post is the owner's own text, but the built site is public and the
 * editor preview runs inside the app: raw HTML in a post is shown as text, never run, and a link or picture may only
 * point at http(s), mailto, or a path on the site itself (no `javascript:`, `data:` or `file:`).
 *
 * The web editor's preview (src/lib/blogMarkdown.ts) renders with the same rules, so the preview is the page.
 */
import { Marked, type Tokens } from 'marked';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, c => ESCAPES[c]!);

/** A link target a reader may follow: http(s), mailto, or a path, a query or an anchor on the site. */
export function safeHref(href: string | null | undefined): string | null {
  const h = (href ?? '').trim();
  if (!h) return null;
  if (/^(https?:|mailto:)/i.test(h)) return h;
  // No scheme at all ("posts/x/", "/tags/m31/", "#top", "?page=2"): a colon before any / ? # would be one.
  if (!/^[^/?#]*:/.test(h)) return h;
  return null;
}

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag): string {
      return escape(token.text);
    },
    link(this: { parser: { parseInline(tokens: Tokens.Generic[]): string } }, token: Tokens.Link): string {
      const text = this.parser.parseInline(token.tokens);
      const href = safeHref(token.href);
      if (!href) return text;
      const title = token.title ? ` title="${escape(token.title)}"` : '';
      const external = /^https?:/i.test(href) ? ' rel="noopener nofollow"' : '';
      return `<a href="${escape(href)}"${title}${external}>${text}</a>`;
    },
    image(token: Tokens.Image): string {
      const src = safeHref(token.href);
      if (!src) return escape(token.text);
      const title = token.title ? ` title="${escape(token.title)}"` : '';
      return `<img src="${escape(src)}" alt="${escape(token.text)}"${title} loading="lazy">`;
    },
  },
});

/** The post's body as HTML, safe to put in a page. */
export function renderMarkdown(source: string): string {
  return marked.parse(source, { async: false });
}

/** The post's text alone, for a summary or a feed description: Markdown and HTML dropped, spaces collapsed. */
export function plainText(source: string, max = 300): string {
  const html = renderMarkdown(source);
  const text = html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : text;
}
