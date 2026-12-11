/**
 * The blog editor's preview: Markdown to HTML with the same rules as the built site (server/lib/blog/markdown.ts), so
 * what the preview shows is what the blog shows. Raw HTML in a post is shown as text, never run; a link or picture may
 * only point at http(s), mailto, or a path on the site.
 */
import { Marked, type Tokens } from 'marked';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, c => ESCAPES[c] ?? c);

export function safeHref(href: string | null | undefined): string | null {
  const h = (href ?? '').trim();
  if (!h) return null;
  if (/^(https?:|mailto:)/i.test(h)) return h;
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
      // In the app's preview a link opens in a new tab, never in place of the editor.
      return `<a href="${escape(href)}"${title} target="_blank" rel="noopener noreferrer">${text}</a>`;
    },
    image(token: Tokens.Image): string {
      const src = safeHref(token.href);
      if (!src) return escape(token.text);
      const title = token.title ? ` title="${escape(token.title)}"` : '';
      return `<img src="${escape(src)}" alt="${escape(token.text)}"${title} loading="lazy">`;
    },
  },
});

export function renderBlogMarkdown(source: string): string {
  return marked.parse(source, { async: false });
}
