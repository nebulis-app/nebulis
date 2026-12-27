/**
 * Small drawings for the two key steps: which button to press on ZWO's page, and the file going into Nebulis. Drawings, not
 * screenshots, so they carry no one else's page and need no update when it changes. The words beside them say the same.
 */
const GOOGLE_DRIVE = 'Google Drive Download';
const GOOGLE_PLAY = 'Google Play';
const APP = 'Seestar';

function Frame({ isDark, children }: { isDark: boolean; children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 320 130" aria-hidden="true" className={`block w-full rounded-xl border ${isDark ? 'border-slate-800 bg-slate-950 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
      {children}
    </svg>
  );
}

export function DownloadArt({ isDark }: { isDark: boolean }) {
  return (
    <Frame isDark={isDark}>
      <g fill="currentColor" opacity="0.45"><circle cx="16" cy="14" r="3" /><circle cx="27" cy="14" r="3" /><circle cx="38" cy="14" r="3" /></g>
      <line x1="0" x2="320" y1="27" y2="27" stroke="currentColor" opacity="0.3" />
      <rect x="24" y="48" width="58" height="58" rx="13" fill="currentColor" opacity="0.2" />
      <path d="M41 92 53 66l12 26M39 73l30-11" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <text x="98" y="53" fontSize="13" fontWeight="600" fill="currentColor">{APP}</text>
      <g opacity="0.55">
        <rect x="98" y="62" width="112" height="22" rx="7" fill="none" stroke="currentColor" />
        <text x="154" y="77" fontSize="10.5" textAnchor="middle" fill="currentColor">{GOOGLE_PLAY}</text>
      </g>
      <g className="text-accent-500">
        <rect x="98" y="90" width="150" height="26" rx="8" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="2" />
        <text x="173" y="107" fontSize="11" fontWeight="600" textAnchor="middle" fill="currentColor">{GOOGLE_DRIVE}</text>
        <path d="M290 103h-30m9-8-9 8 9 8" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </Frame>
  );
}

export function UploadArt({ isDark }: { isDark: boolean }) {
  return (
    <Frame isDark={isDark}>
      <path d="M40 34h34l16 16v52H40z" fill="currentColor" fillOpacity="0.15" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M74 34v16h16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <text x="65" y="82" fontSize="12" fontWeight="600" textAnchor="middle" fill="currentColor">.apk</text>
      <path d="M108 68h64m-12-11 12 11-12 11" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <g className="text-accent-500">
        <rect x="192" y="32" width="92" height="72" rx="12" fill="currentColor" fillOpacity="0.12" stroke="currentColor" strokeWidth="2" strokeDasharray="6 5" />
        <circle cx="224" cy="68" r="9" fill="none" stroke="currentColor" strokeWidth="4" />
        <path d="M233 68h24m-7 0v8m-8-8v6" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </g>
    </Frame>
  );
}
