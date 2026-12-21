import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import type { PluginBlock, PluginCell } from '../../lib/api/pluginUi';

/**
 * Draws a plugin's panel from its blocks (jjmartres/nebulis#7). Everything a plugin sends is text put into React
 * elements: no HTML string is ever handed to the page, so a plugin cannot run script or restyle Nebulis. The server
 * checked the blocks already; this side checks links and images again.
 */

const appPath = (href: string) => /^\/(?!\/)/.test(href);
const webUrl = (href: string) => /^https?:\/\//i.test(href);

function cellText(v: PluginCell): string {
  if (v === null) return '—';
  if (typeof v === 'boolean') return v ? '✓' : '✗';
  return String(v);
}

/**
 * A small part of Markdown, as React elements: paragraphs, `- ` and `1. ` lists, **bold**, *italic*, `code` and
 * [links](https://…). Anything else, HTML included, stays plain text.
 */
export function MiniMarkdown({ text, linkClass }: { text: string; linkClass: string }) {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split('\n');
        if (lines.every(l => /^\s*[-*]\s+/.test(l))) {
          return <ul key={i} className="list-disc pl-5 space-y-0.5">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*[-*]\s+/, ''), linkClass)}</li>)}</ul>;
        }
        if (lines.every(l => /^\s*\d+[.)]\s+/.test(l))) {
          return <ol key={i} className="list-decimal pl-5 space-y-0.5">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*\d+[.)]\s+/, ''), linkClass)}</li>)}</ol>;
        }
        return <p key={i}>{lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, linkClass)}</Fragment>)}</p>;
      })}
    </>
  );
}

const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function inline(text: string, linkClass: string): ReactNode[] {
  return text.split(INLINE).filter(Boolean).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={i} className="font-mono text-[0.92em]">{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) return <SafeLink key={i} href={link[2]} className={linkClass}>{link[1]}</SafeLink>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** A page of this Nebulis opens in place; an http(s) address in a new tab; anything else is not a link. */
function SafeLink({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  if (appPath(href)) return <Link to={href} className={className}>{children}</Link>;
  if (webUrl(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={`${className} inline-flex items-center gap-1`}>
        {children}<ExternalLink className="w-3 h-3" aria-hidden="true" />
      </a>
    );
  }
  return <span>{children}</span>;
}

export function PluginBlocks({ blocks }: { blocks: PluginBlock[] }) {
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';
  const border = isDark ? 'border-slate-800' : 'border-slate-200';
  const linkClass = isDark ? 'text-accent-400 hover:text-accent-300 underline-offset-2 hover:underline' : 'text-accent-700 hover:text-accent-800 underline-offset-2 hover:underline';

  const render = (b: PluginBlock, i: number): ReactNode => {
    switch (b.type) {
      case 'markdown':
        return <div key={i} className={`space-y-2 text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}><MiniMarkdown text={b.text} linkClass={linkClass} /></div>;
      case 'keyValue':
        return (
          <dl key={i} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {b.items.map((it, j) => (
              <Fragment key={j}>
                <dt className={muted}>{it.key}</dt>
                <dd className={`${strong} tabular-nums`}>{cellText(it.value)}</dd>
              </Fragment>
            ))}
          </dl>
        );
      case 'list': {
        const Tag = b.ordered ? 'ol' : 'ul';
        return <Tag key={i} className={`${b.ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-0.5 text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{b.items.map((it, j) => <li key={j}>{it}</li>)}</Tag>;
      }
      case 'table':
        return (
          <div key={i} className={`overflow-x-auto rounded-lg border ${border}`}>
            <table className="w-full text-xs">
              <thead>
                <tr className={isDark ? 'bg-slate-900/60' : 'bg-slate-50'}>
                  {b.columns.map((c, j) => <th key={j} scope="col" className={`px-3 py-1.5 text-left font-medium ${muted}`}>{c}</th>)}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, j) => (
                  <tr key={j} className={`border-t ${border}`}>
                    {b.columns.map((_, k) => <td key={k} className={`px-3 py-1.5 tabular-nums ${strong}`}>{cellText(row[k] ?? null)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'image':
        // The server only passes paths under /api/ (its own, or its proxy of the plugin's images).
        if (!b.src.startsWith('/api/')) return null;
        return (
          <figure key={i} className="space-y-1">
            <img src={b.src} alt={b.alt} loading="lazy" className={`max-w-full rounded-lg border ${border}`} />
            {b.caption && <figcaption className={`text-xs ${muted}`}>{b.caption}</figcaption>}
          </figure>
        );
      case 'link':
        return <div key={i} className="text-sm"><SafeLink href={b.href} className={linkClass}>{b.label}</SafeLink></div>;
      case 'card':
        return (
          <section key={i} className={`rounded-xl border p-3 space-y-2.5 ${border} ${isDark ? 'bg-slate-900/40' : 'bg-white'}`}>
            {b.title && <h4 className={`text-[0.8125rem] font-semibold ${strong}`}>{b.title}</h4>}
            {b.blocks.map(render)}
          </section>
        );
      default:
        return null;
    }
  };

  return <div className="space-y-3">{blocks.map(render)}</div>;
}
