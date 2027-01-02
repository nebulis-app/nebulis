/**
 * Step by step, what to put where to post a finished picture on AstroBin and on r/astrophotography, within each
 * site's rules. Neither site takes a post from another app, so the guide prepares the words and the files and opens
 * the right page; the person posts.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Copy, Download, ExternalLink, Loader2, Send } from 'lucide-react';
import { PublishedSiteIcon } from '../share/PublishedLinks';
import type { PublishedSite } from '../share/publishedSites';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { getInputClass } from '../ui/formClasses';
import { setUiSetting } from '../../lib/uiSettings';
import { updateGear } from '../../lib/api/gear';
import { setProcessedImagePublication } from '../../lib/api/library';
import { formatDate } from '../../lib/formatLocale';
import { useTheme } from '../../hooks/useTheme';
import {
  astrobinCsv, astrobinDescription, filterNames, filtersWithoutId, integrationText, isAstrobinImageUrl, isRedditPostUrl, looksLikeService,
  processingTooShort, redditComment, redditSubmitUrl, redditTitle, titleProblems, type PublishFacts,
} from '../../lib/publishGuide';
import type { SharedPicture } from '../../lib/pictureShareFacts';
import { astrobinIdOf, astrobinIdsOf, filterGearsOf, filterLabelsOf, gearOf, usePublishSource } from './usePublishFacts';

const IDS_KEY = 'nebulis_astrobin_filter_ids' as const;
const LINKS_KEY = 'nebulis_astrobin_links' as const;

function readMap(key: string): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {};
  } catch { return {}; }
}
function writeMap(key: typeof IDS_KEY | typeof LINKS_KEY, map: Record<string, string>) {
  try { setUiSetting(key, JSON.stringify(map)); } catch { /* storage unavailable */ }
}

type Site = 'astrobin' | 'reddit';

export function PublishGuide({ picture, onDownloadPicture, copy, saving }: {
  picture: SharedPicture;
  onDownloadPicture: () => void;
  copy: (text: string, done: string) => void;
  saving: boolean;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const { source, pending } = usePublishSource(picture);
  const [site, setSite] = useState<Site>('astrobin');
  const [dates, setDates] = useState<string[] | null>(null);
  const [showNights, setShowNights] = useState(false);
  const queryClient = useQueryClient();
  // AstroBin numbers: the ones typed in this guide, then the ones saved on the filters' gear, then the ones this
  // browser remembers (a filter with no gear, or a number typed before numbers were saved on the gear).
  const [stored, setStored] = useState(() => readMap(IDS_KEY));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const linkKey = picture.path ?? picture.originalUrl;
  // The addresses typed here; until then, the ones kept with the picture (or, for a raw frame, in this browser).
  const [typedLink, setTypedLink] = useState<string | null>(null);
  const [typedPost, setTypedPost] = useState<string | null>(null);
  const [edits, setEdits] = useState<{ abTitle?: string; abText?: string; rTitle?: string; rText?: string }>({});

  // The nights start as the ones the picture is known to use, until the person changes them.
  const chosen = useMemo(() => dates ?? source?.defaultDates ?? [], [dates, source]);
  const facts: PublishFacts | null = useMemo(() => source && {
    name: source.name,
    catalogId: source.catalogId,
    nights: source.nights.filter(n => chosen.includes(n.date)),
    gear: gearOf(source, chosen),
    filterLabels: filterLabelsOf(source, chosen),
    processing: source.processing,
    software: source.software,
  }, [source, chosen]);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-slate-800' : 'border-slate-200';
  const input = getInputClass(isDark);
  const warnCls = isDark ? 'text-amber-300' : 'text-amber-700';

  if (!picture.objectId) return <p className={`p-8 text-center text-sm ${muted}`}>{t('publishGuide.noObject')}</p>;
  if (pending || !source || !facts) return <Loader2 aria-label={t('shareDialog.preparing')} className={`mx-auto my-16 h-6 w-6 animate-spin ${muted}`} />;

  const abTitle = edits.abTitle ?? (facts.catalogId ? `${facts.name} (${facts.catalogId})` : facts.name);
  const abText = edits.abText ?? astrobinDescription(facts);
  const rTitle = edits.rTitle ?? redditTitle(facts);
  const rText = edits.rText ?? redditComment(facts);
  const problems = titleProblems(rTitle, facts);
  const ids = { ...stored, ...astrobinIdsOf(source, chosen), ...typed };
  const missingIds = filtersWithoutId(facts.nights, ids);
  const link = typedLink ?? source.publication?.astrobinUrl ?? readMap(LINKS_KEY)[linkKey] ?? '';
  const linkOk = isAstrobinImageUrl(link);
  const post = typedPost ?? source.publication?.redditUrl ?? '';
  const postOk = isRedditPostUrl(post);
  const total = facts.nights.reduce((n, x) => n + x.exposureSec, 0);
  const service = looksLikeService([...facts.gear.telescope, ...chosen.map(d => source.telescopes.find(s => s.id === source.telescopeOf[d])?.name ?? '')]);
  const allDates = [...new Set(source.nights.map(n => n.date))].sort();

  const setId = (filter: string, value: string) => {
    const digits = value.replace(/\D/g, '');
    setTyped(v => ({ ...v, [filter]: digits }));
    const next = { ...stored, [filter]: digits };
    setStored(next);
    writeMap(IDS_KEY, next);
  };
  /** Once typed, the number goes on each filter the name stands for, so every browser and app finds it there. */
  const saveIdOnGear = async (filter: string) => {
    if (!(filter in typed)) return;
    const n = /^\d+$/.test(typed[filter]) ? Number(typed[filter]) : null;
    const items = (filterGearsOf(source, chosen).get(filter) ?? []).filter(g => astrobinIdOf(g) !== n);
    if (!items.length) return;
    try {
      for (const g of items) {
        const specs = { ...g.specs };
        if (n) specs.astrobinId = n;
        else delete specs.astrobinId;
        await updateGear(g.id, { specs });
      }
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['gear'] }), queryClient.invalidateQueries({ queryKey: ['publish-source'] })]);
    } catch { /* not an admin, or offline: this browser still remembers it */ }
  };
  const saveLink = (value: string) => { setTypedLink(value); writeMap(LINKS_KEY, { ...readMap(LINKS_KEY), [linkKey]: value.trim() }); };
  /** Once typed, an address (or its removal) is kept with the picture, so the guide and the gallery show it later. */
  const publish = async (field: 'astrobinUrl' | 'redditUrl', value: string, ok: boolean) => {
    const v = value.trim();
    if (!source.recordId || (v && !ok) || v === (source.publication?.[field] ?? '')) return;
    try {
      await setProcessedImagePublication(source.objectId, source.recordId, { [field]: v || null });
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['publish-source'] }), queryClient.invalidateQueries({ queryKey: ['all-library-images'] })]);
    } catch { /* not an admin, or offline: the address stays in this guide */ }
  };
  const day = (iso: string | null) => (iso ? formatDate(new Date(iso), { dateStyle: 'medium' }) : '');
  const statusLink = (href: string, label: string, site: PublishedSite) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2"><PublishedSiteIcon site={site} className="h-3.5 w-3.5" />{label}<ExternalLink className="h-3 w-3" /></a>
  );
  // The Bortle class is the person's own site's: left out for a remote observatory's frames.
  const acquisition = source.acquisition && { ...source.acquisition, bortle: service ? null : source.acquisition.bortle };
  const csvText = astrobinCsv(facts.nights, ids, acquisition).trimEnd();
  const csvRows = Math.max(0, csvText.split('\n').length - 1);
  const downloadCsv = () => {
    const url = URL.createObjectURL(new Blob([`${csvText}\n`], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${facts.name.replace(/[^\w.-]+/g, '-')}-astrobin-acquisitions.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const step = (n: number, title: string, action: ReactNode, body?: ReactNode) => (
    <li key={`${site}-${n}`} className={`flex gap-3 border-t py-3 first:border-t-0 ${line}`}>
      <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-100 text-slate-700'}`}>{n}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">{title}</p>
          <div className="flex shrink-0 gap-2">{action}</div>
        </div>
        {body && <div className="mt-2 flex flex-col gap-1.5">{body}</div>}
      </div>
    </li>
  );
  const copyBtn = (text: string) => (
    <Button variant="secondary" size="sm" onClick={() => copy(text, t('publishGuide.copied'))}><Copy className="h-3.5 w-3.5" />{t('publishGuide.copy')}</Button>
  );
  const openBtn = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${isDark ? 'bg-slate-100 text-slate-900 hover:bg-white' : 'bg-slate-900 text-white hover:bg-slate-700'}`}>
      {label}<ExternalLink className="h-3.5 w-3.5" />
    </a>
  );
  const warn = (text: string) => <p className={`flex items-start gap-1.5 text-xs ${warnCls}`}><AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />{text}</p>;
  const ok = (text: string) => <p className={`flex items-start gap-1.5 text-xs ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}><Check className="mt-px h-3.5 w-3.5 shrink-0" />{text}</p>;
  const area = (value: string, onChange: (v: string) => void, rows: number, label: string) => (
    <textarea value={value} onChange={e => onChange(e.target.value)} rows={rows} aria-label={label} className={`${input} font-mono !text-xs leading-relaxed`} />
  );

  const tab = (each: Site, label: string) => (
    <button type="button" role="tab" aria-selected={site === each} onClick={() => setSite(each)}
      className={`rounded-xl px-3 py-1.5 text-sm font-medium ${site === each ? (isDark ? 'bg-slate-800 text-slate-100' : 'bg-slate-100 text-slate-900') : muted}`}>
      {label}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={t('publishGuide.where')} className="flex gap-1">{tab('astrobin', 'AstroBin')}{tab('reddit', 'Reddit r/astrophotography')}</div>
        <p className={`text-xs ${muted}`}>
          {t('publishGuide.subsUsed', { count: chosen.length, total: integrationText(total), filters: filterNames(facts.nights).join(', ') || '—' })}
          {' '}<button type="button" onClick={() => setShowNights(v => !v)} className="underline underline-offset-2">{t('publishGuide.changeNights')}</button>
        </p>
      </div>
      {source.recordId && (
        <p className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${source.publication ? (isDark ? 'text-emerald-300' : 'text-emerald-700') : muted}`}>
          <Send className="h-3.5 w-3.5 shrink-0" />
          {source.publication ? <>
            <span>{t('publishGuide.status.published')}</span>
            {source.publication.astrobinUrl && statusLink(source.publication.astrobinUrl, t('publishGuide.status.on', { site: 'AstroBin', date: day(source.publication.astrobinAt) }), 'astrobin')}
            {source.publication.redditUrl && statusLink(source.publication.redditUrl, t('publishGuide.status.on', { site: 'Reddit', date: day(source.publication.redditAt) }), 'reddit')}
          </> : <span>{t('publishGuide.status.none')}</span>}
        </p>
      )}
      {!source.knownDates && warn(t('publishGuide.guessedNights'))}
      {showNights && (
        <div className={`flex flex-wrap gap-x-4 gap-y-1.5 rounded-xl border p-3 ${line}`}>
          {allDates.map(d => (
            <Checkbox key={d} checked={chosen.includes(d)} onChange={on => setDates(on ? [...chosen, d].sort() : chosen.filter(x => x !== d))}>{d}</Checkbox>
          ))}
        </div>
      )}
      {service && warn(t('publishGuide.service'))}

      {site === 'astrobin' ? (
        <ol className="flex flex-col">
          {step(1, t('publishGuide.ab.download'), <Button variant="secondary" size="sm" onClick={onDownloadPicture} disabled={saving}><Download className="h-3.5 w-3.5" />{t('publishGuide.downloadPicture')}</Button>,
            <p className={`text-xs ${muted}`}>{t('publishGuide.ab.downloadNote')}</p>)}
          {step(2, t('publishGuide.ab.open'), openBtn('https://app.astrobin.com/uploader', t('publishGuide.ab.openButton')))}
          {step(3, t('publishGuide.ab.title'), copyBtn(abTitle),
            <input value={abTitle} onChange={e => setEdits(v => ({ ...v, abTitle: e.target.value }))} aria-label={t('publishGuide.ab.title')} className={input} />)}
          {step(4, t('publishGuide.ab.description'), copyBtn(abText), area(abText, v => setEdits(e => ({ ...e, abText: v })), 9, t('publishGuide.ab.description')))}
          {step(5, t('publishGuide.ab.csv'), <>
            {facts.nights.length > 0 && copyBtn(csvText)}
            <Button variant="secondary" size="sm" onClick={downloadCsv} disabled={!facts.nights.length} aria-label={t('publishGuide.ab.csvButton')} title={t('publishGuide.ab.csvButton')} className="!px-2"><Download className="h-3.5 w-3.5" /></Button>
          </>, <>
            {facts.nights.length > 0 && missingIds.length > 0 && warn(t('publishGuide.ab.missingIds', { filters: missingIds.join(', ') }))}
            {/* AstroBin's import takes the CSV pasted in its box: shown as it will be pasted. */}
            {facts.nights.length > 0 && (
              <textarea value={csvText} readOnly rows={Math.min(csvText.split('\n').length, 8)} aria-label={t('publishGuide.ab.csvLabel')}
                onFocus={e => e.currentTarget.select()} className={`${input} font-mono !text-xs leading-relaxed`} />
            )}
            <p className={`text-xs ${muted}`}>{t('publishGuide.ab.csvNote', { rows: csvRows })}</p>
            {filterNames(facts.nights.filter(n => n.filter)).map(f => (
              <label key={f} className="flex items-center gap-2 text-xs">
                {/* The frame name is what the CSV keys on; the linked gear says which AstroBin filter page to look up. */}
                <span className="w-24 shrink-0 font-medium">{f}</span>
                {facts.filterLabels?.[f] && facts.filterLabels[f] !== f && <span className={`min-w-0 flex-1 truncate ${muted}`} title={facts.filterLabels[f]}>→ {facts.filterLabels[f]}</span>}
                <input value={ids[f] ?? ''} onChange={e => setId(f, e.target.value)} onBlur={() => void saveIdOnGear(f)} aria-label={`${f} ${t('publishGuide.ab.idPlaceholder')}`} inputMode="numeric" placeholder={t('publishGuide.ab.idPlaceholder')} className={`${input} !w-40 !py-1`} />
              </label>
            ))}
          </>)}
          {step(6, t('publishGuide.ab.link'), null, <>
            <input value={link} onChange={e => saveLink(e.target.value)} onBlur={() => void publish('astrobinUrl', link, linkOk)} placeholder={t('publishGuide.ab.linkPlaceholder')} aria-label={t('publishGuide.ab.link')} className={input} />
            {link.trim() ? (linkOk ? ok(t('publishGuide.ab.linkOk')) : warn(t('publishGuide.ab.linkBad'))) : <p className={`text-xs ${muted}`}>{t('publishGuide.ab.linkNote')}</p>}
          </>)}
        </ol>
      ) : (
        <ol className="flex flex-col">
          {step(1, t('publishGuide.rd.title'), copyBtn(rTitle), <>
            <input value={rTitle} onChange={e => setEdits(v => ({ ...v, rTitle: e.target.value }))} aria-label={t('publishGuide.rd.title')} className={input} />
            {(['object', 'gear', 'words', 'shout'] as const).map(c => (problems.includes(c) ? <div key={c}>{warn(t(`publishGuide.rd.check.${c}Bad`))}</div> : <div key={c}>{ok(t(`publishGuide.rd.check.${c}`))}</div>))}
          </>)}
          {step(2, t('publishGuide.rd.open'), openBtn(redditSubmitUrl(rTitle, linkOk ? link : undefined), t('publishGuide.rd.openButton')), <>
            {linkOk ? ok(t('publishGuide.rd.withLink')) : (
              <div className="flex flex-wrap items-center gap-2">
                <p className={`text-xs ${muted}`}>{t('publishGuide.rd.withoutLink')}</p>
                <Button variant="secondary" size="sm" onClick={onDownloadPicture} disabled={saving}><Download className="h-3.5 w-3.5" />{t('publishGuide.downloadPicture')}</Button>
              </div>
            )}
          </>)}
          {step(3, t('publishGuide.rd.comment'), copyBtn(rText), <>
            {warn(t('publishGuide.rd.commentRequired'))}
            {area(rText, v => setEdits(e => ({ ...e, rText: v })), 12, t('publishGuide.rd.comment'))}
            {processingTooShort(source.processing) && warn(t('publishGuide.rd.processingShort'))}
          </>)}
          {step(4, t('publishGuide.rd.flair'), null, <p className={`text-xs ${muted}`}>{t('publishGuide.rd.flairNote')}</p>)}
          {step(5, t('publishGuide.rd.link'), null, <>
            <input value={post} onChange={e => setTypedPost(e.target.value)} onBlur={() => void publish('redditUrl', post, postOk)} placeholder={t('publishGuide.rd.linkPlaceholder')} aria-label={t('publishGuide.rd.link')} className={input} />
            {post.trim() ? (postOk ? ok(t(source.recordId ? 'publishGuide.rd.linkOk' : 'publishGuide.rd.linkOkLocal')) : warn(t('publishGuide.rd.linkBad'))) : <p className={`text-xs ${muted}`}>{t('publishGuide.rd.linkNote')}</p>}
          </>)}
        </ol>
      )}
      <p className={`text-xs ${muted}`}>{t('publishGuide.privacy')}</p>
    </div>
  );
}
