/**
 * The blog's one theme, in the Nebulis colours: night blue and mist, with the accent set in the blog's settings. Light
 * or dark follows the reader's system. Text and links keep a contrast of at least 4.5:1 in both: the accent is used as
 * is on the dark background and darkened on the light one.
 */
import { shareFontFaces } from '../share/shareFonts.js';

export function themeCss(accent: string): string {
  return `${shareFontFaces('fonts/')}
:root{--accent:${accent};--bg:#f6f7fb;--card:#ffffff;--text:#0f1524;--muted:#4a5a72;--line:#dde3ec;
--link:color-mix(in srgb,var(--accent) 55%,#000);--tagbg:color-mix(in srgb,var(--accent) 14%,#fff);color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#0b101c;--card:#0f1524;--text:#e8edf4;--muted:#9fb0c8;--line:#1f2a3d;
--link:color-mix(in srgb,var(--accent) 80%,#fff);--tagbg:color-mix(in srgb,var(--accent) 18%,#0f1524)}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:400 1.0625rem/1.7 Inter,system-ui,-apple-system,'Segoe UI',sans-serif}
a{color:var(--link)}
a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
img{max-width:100%;height:auto}
.skip{position:absolute;left:-999px;top:0;background:var(--card);padding:.5rem 1rem}
.skip:focus{left:1rem;z-index:2}
.wrap{max-width:46rem;margin:0 auto;padding:0 1.25rem}
header.site{border-bottom:1px solid var(--line);background:var(--card)}
header.site .wrap{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem 1.25rem;padding-top:1rem;padding-bottom:1rem}
.brand{display:flex;align-items:center;gap:.75rem;text-decoration:none;color:var(--text);margin-right:auto}
.brand img{width:44px;height:44px;border-radius:50%;border:2px solid var(--accent)}
.brand .t{font:700 1.25rem/1.2 'Space Grotesk',Inter,sans-serif}
.brand .s{display:block;font-size:.875rem;color:var(--muted)}
nav.site a{color:var(--muted);text-decoration:none;margin-left:1rem;font-weight:500}
nav.site a:first-child{margin-left:0}
nav.site a[aria-current=page],nav.site a:hover{color:var(--text);text-decoration:underline;text-decoration-color:var(--accent);text-underline-offset:.3em}
main{padding:2rem 0 3rem}
h1,h2,h3{font-family:'Space Grotesk',Inter,sans-serif;line-height:1.25}
h1{font-size:2rem;margin:.25rem 0 1rem}
.feed{list-style:none;margin:0;padding:0;display:grid;gap:1.75rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:1rem;overflow:hidden}
.card .pic{display:block;aspect-ratio:3/2;background:#0f1524}
.card .pic img{width:100%;height:100%;object-fit:cover;display:block}
.card .body{padding:1rem 1.25rem 1.25rem}
.card h2{margin:.1rem 0 .35rem;font-size:1.35rem}
.card h2 a{color:var(--text);text-decoration:none}
.card h2 a:hover{text-decoration:underline;text-decoration-color:var(--accent)}
.meta{color:var(--muted);font-size:.875rem}
.excerpt{margin:.5rem 0 0}
.tags{list-style:none;padding:0;margin:.75rem 0 0;display:flex;flex-wrap:wrap;gap:.4rem}
.tags a{display:inline-block;background:var(--tagbg);color:var(--text);text-decoration:none;border-radius:999px;padding:.1rem .65rem;font-size:.8125rem}
.tags a:hover{text-decoration:underline}
.pager{display:flex;justify-content:space-between;gap:1rem;margin-top:2rem;font-weight:500}
article.post figure{margin:0 0 1.5rem}
article.post figure img{display:block;border-radius:.75rem;width:100%}
article.post figcaption{color:var(--muted);font-size:.875rem;margin-top:.4rem}
.prose>*+*{margin-top:1em}
.prose blockquote{margin-left:0;padding-left:1rem;border-left:3px solid var(--accent);color:var(--muted)}
.prose code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em;background:var(--tagbg);border-radius:.25rem;padding:.05rem .3rem}
.prose pre{background:var(--card);border:1px solid var(--line);border-radius:.5rem;padding:.9rem;overflow-x:auto}
.prose pre code{background:none;padding:0}
.prose table{border-collapse:collapse;display:block;overflow-x:auto}
.prose th,.prose td{border:1px solid var(--line);padding:.3rem .6rem}
.prose img{border-radius:.5rem}
.facts{margin:2rem 0 0;padding:1rem 1.25rem;background:var(--card);border:1px solid var(--line);border-radius:1rem;display:grid;grid-template-columns:minmax(7rem,auto) 1fr;gap:.35rem 1rem;font-size:.9375rem}
.facts dt{color:var(--muted)}
.facts dd{margin:0}
.facts ul{list-style:none;margin:0;padding:0}
.nights{margin:1rem 0 0;overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:1rem;padding:.75rem 1.25rem 1rem}
.nights table{border-collapse:collapse;width:100%;font-size:.875rem}
.nights caption{text-align:left;color:var(--muted);padding:.25rem 0 .5rem}
.nights th,.nights td{text-align:left;padding:.35rem .75rem .35rem 0;border-top:1px solid var(--line);vertical-align:top}
.nights thead th{color:var(--muted);font-weight:500;border-top:0}
.nights tbody th{font-weight:500;white-space:nowrap}
.around{display:flex;justify-content:space-between;gap:1rem;margin-top:2.5rem;padding-top:1rem;border-top:1px solid var(--line)}
.around a{max-width:48%}
.around .next{text-align:right;margin-left:auto}
.around small{display:block;color:var(--muted)}
.taglist{list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:.5rem}
.in-series{margin-top:.75rem}
.gallery{list-style:none;margin:2rem 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr));gap:1rem}
.gallery figure{margin:0}
.gallery img{display:block;width:100%;aspect-ratio:3/2;object-fit:cover;border-radius:.75rem;background:#0f1524}
.gallery figcaption{color:var(--muted);font-size:.875rem;margin-top:.35rem}
footer.site{border-top:1px solid var(--line);color:var(--muted);font-size:.875rem;padding:1.5rem 0 2.5rem}
footer.site .wrap{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;justify-content:space-between}
@media (max-width:40rem){body{font-size:1rem}h1{font-size:1.6rem}nav.site{width:100%}.facts{grid-template-columns:1fr}.facts dt{margin-top:.4rem}}
`;
}
