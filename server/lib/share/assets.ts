// The stylesheet and script of a shared page. Strings, so every build (tsx, the
// packaged installers, Docker) carries them without a copy step.
export const SHARE_CSS = `/* Fonts are the app's own files, uploaded beside this one (see deploy.sh). */
@font-face { font-family: 'Inter'; font-weight: 400; font-display: swap; src: url(fonts/inter-latin-400-normal.woff2) format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
@font-face { font-family: 'Inter'; font-weight: 400; font-display: swap; src: url(fonts/inter-latin-ext-400-normal.woff2) format('woff2'); unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF; }
@font-face { font-family: 'Inter'; font-weight: 600; font-display: swap; src: url(fonts/inter-latin-600-normal.woff2) format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
@font-face { font-family: 'Inter'; font-weight: 600; font-display: swap; src: url(fonts/inter-latin-ext-600-normal.woff2) format('woff2'); unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF; }
@font-face { font-family: 'Space Grotesk'; font-weight: 700; font-display: swap; src: url(fonts/space-grotesk-latin-700-normal.woff2) format('woff2'); unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
@font-face { font-family: 'Space Grotesk'; font-weight: 700; font-display: swap; src: url(fonts/space-grotesk-latin-ext-700-normal.woff2) format('woff2'); unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF; }

:root {
  color-scheme: dark;
  --bg: #0e0f11;
  --panel: #191a1d;
  --line: #27282d;
  --pill: #3a3b42;
  --text: #f2f2f4;
  --soft: #c3c5cb;
  --muted: #8b8d96;
  --accent: #f59e0b;
  --display: 'Space Grotesk', system-ui, sans-serif;
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font: 400 15px/1.55 Inter, system-ui, -apple-system, "Segoe UI", sans-serif;
}
a { color: inherit; }
h1, h2, h3, .word, .tile-title { font-family: var(--display); font-weight: 700; }

.bar {
  display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px;
  padding: 14px 16px; border-bottom: 1px solid var(--line);
}
.brand { text-decoration: none; font-size: 23px; }
.word b { color: var(--accent); font-weight: 700; }
.bar-end, .langs { display: flex; align-items: center; gap: 8px; }
.langs a { color: var(--muted); text-decoration: none; font-size: 12px; font-weight: 600; }
.langs a[aria-current="page"] { color: var(--text); }
.pill {
  display: inline-flex; align-items: center; min-height: 28px; padding: 3px 12px;
  border: 1px solid var(--pill); border-radius: 999px; background: transparent;
  color: var(--soft); font: inherit; font-size: 13px; text-decoration: none;
}
a.pill:hover, button.pill:hover { border-color: var(--accent); color: var(--text); }
.pill.off { opacity: 0.4; }
a:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

main { padding: 26px 16px 40px; }
h1 { font-size: clamp(28px, 5vw, 42px); line-height: 1.15; margin: 0; }
.lede { color: var(--soft); max-width: 62ch; margin: 8px 0 0; }
.summary {
  margin: 10px 0 0; color: var(--muted); font-size: 12px; font-weight: 600;
  letter-spacing: 0.1em; text-transform: uppercase;
}

.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr)); gap: 15px; margin-top: 22px; }
.tile {
  display: flex; flex-direction: column; padding-bottom: 12px; overflow: hidden; text-decoration: none;
  background: var(--panel); border: 1px solid var(--line); border-radius: 16px;
}
.tile:hover { border-color: var(--pill); }
.tile img { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; display: block; background: #08090a; margin-bottom: 11px; }
.tile span { padding: 0 14px; }
.tile-title { font-size: 16px; }
.tile-object { color: var(--muted); font-size: 13px; margin-top: 3px; }
.tile-meta { color: var(--soft); font-size: 12px; margin-top: 6px; }

.walk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 14px; }
.walk .count { margin-left: auto; color: var(--muted); font-size: 14px; }
.picture { margin: 0 0 22px; }
.picture img {
  display: block; max-width: 100%; max-height: 82vh; margin: 0 auto; cursor: zoom-in;
  border: 1px solid var(--line); border-radius: 16px;
}

dl { margin: 18px 0 0; }
dt { color: var(--muted); font-size: 11px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; }
dd { margin: 2px 0 0; }
.stats, .facts { display: flex; flex-wrap: wrap; gap: 10px; }
.stats > div, .facts > div { border: 1px solid var(--line); border-radius: 12px; padding: 8px 14px; background: var(--panel); }
.facts > div { background: var(--bg); }

.objects { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 460px), 1fr)); gap: 15px; margin-top: 28px; }
.object { border: 1px solid var(--line); border-radius: 16px; background: var(--panel); padding: 20px; }
.object h2 { margin: 0; font-size: 22px; }
.object h2 span { color: var(--muted); font-size: 15px; margin-left: 6px; }
.object p { color: var(--soft); max-width: 72ch; margin: 10px 0 0; }
.object h3 { margin: 18px 0 0; font-size: 14px; }
.object h3 + p { margin-top: 4px; }

footer {
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px;
  padding: 20px 16px 32px; color: var(--muted); font-size: 13px;
}
footer p { margin: 0; }
footer a { text-decoration: none; }
footer .word { font-size: 14px; color: var(--text); }
.fine { text-align: right; }
.pixel { position: absolute; width: 1px; height: 1px; opacity: 0; }

dialog.lightbox { border: 0; padding: 0; background: transparent; max-width: 100vw; max-height: 100vh; cursor: zoom-out; }
dialog.lightbox::backdrop { background: rgba(0, 0, 0, 0.92); }
dialog.lightbox img { display: block; max-width: 98vw; max-height: 96vh; }
dialog.lightbox .close { position: fixed; top: 12px; right: 12px; background: var(--panel); }

@media (max-width: 600px) { .fine { text-align: left; } }
`;

export const SHARE_JS = `// Enhancement only: the pages work without this file. On an image page, a click
// on the picture fills the screen and the arrow keys step through the album.
// Every address here comes from our own rendered markup, never from user text.
(() => {
  const picture = document.querySelector('.picture img');
  if (!picture) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'lightbox';
  const image = document.createElement('img');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'pill close';
  close.textContent = 'Close';
  dialog.append(image, close);
  document.body.append(dialog);

  picture.addEventListener('click', () => {
    image.src = picture.dataset.full;
    image.alt = picture.alt;
    dialog.showModal();
  });
  dialog.addEventListener('click', () => dialog.close());

  document.addEventListener('keydown', (event) => {
    const rel = { ArrowLeft: 'prev', ArrowRight: 'next' }[event.key];
    const link = rel && document.querySelector(\`a[rel="\${rel}"]\`);
    if (link) location.assign(link.href);
  });
})();
`;
