import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, ExternalLink, Loader2, RotateCw } from 'lucide-react';
import { checkProcessingTools, getProcessingTools, saveToolPath, setStarColorLookup, type ProcessingTools } from '../../lib/api/imageEdits';
import { Button } from '../ui/Button';
import { getInputClass, Row, Sec, Toggle } from './SettingsUI';

const KEY = ['processing-tools'];
const INFO = {
  graxpert: { name: 'GraXpert', url: 'https://graxpert.com/', uses: 'graxpertUses' },
  starnet: { name: 'StarNet2', url: 'https://starnetastro.com/cli-tools/', uses: 'starnetUses' },
} as const;

/** Whether ASTAP, the plate solver Nebulis installs itself, is ready. Shown under the switch that uses it. */
export function PlateSolverStatus({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const { data } = useQuery({ queryKey: KEY, queryFn: getProcessingTools, staleTime: 60_000 });
  if (!data) return null;
  return data.solverReady
    ? <span className="inline-flex items-center gap-1 text-emerald-500"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />{t('processingTools.solverReady')}</span>
    : <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('processingTools.solverMissing')}</span>;
}

/** The outside programs processing can use, as found on the computer running Nebulis. */
export function ProcessingToolsSection({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const tools = useQuery({ queryKey: KEY, queryFn: getProcessingTools, staleTime: 60_000 });
  const store = (next: ProcessingTools) => queryClient.setQueryData(KEY, next);
  const check = useMutation({ mutationFn: checkProcessingTools, onSuccess: store });
  const lookup = useMutation({ mutationFn: setStarColorLookup, onSuccess: store });
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <Sec
      title={t('processingTools.title')}
      description={t('processingTools.description')}
      isDark={isDark}
      actions={(
        <Button variant="secondary" size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
          {check.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCw className="h-3.5 w-3.5" />}
          {t('processingTools.checkAgain')}
        </Button>
      )}
    >
      {!tools.data ? (
        <p className={`p-4 text-sm ${quiet}`}>{tools.isError ? t('processingTools.failed') : t('processingTools.checking')}</p>
      ) : (
        <>
        <ul className={`divide-y border-b ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`}>
          {tools.data.tools.map(tool => <ToolRow key={tool.id} tool={tool} isDark={isDark} onSaved={store} />)}
        </ul>
        <Row label={t('processingTools.starColors')} description={t('processingTools.starColorsUses')} isDark={isDark}>
          <Toggle
            checked={tools.data.starColorLookup}
            disabled={lookup.isPending}
            onChange={enabled => lookup.mutate(enabled)}
            label={t('processingTools.starColors')}
          />
        </Row>
        </>
      )}
    </Sec>
  );
}

function ToolName({ name, found, status, quiet }: { name: string; found: boolean; status: string; quiet: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
      {name}
      <span className={`inline-flex items-center gap-1 text-xs ${found ? 'text-emerald-500' : quiet}`}>
        {found && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
        {status}
      </span>
    </p>
  );
}

function ToolRow({ tool, isDark, onSaved }: { tool: ProcessingTools['tools'][number]; isDark: boolean; onSaved: (next: ProcessingTools) => void }) {
  const { t } = useTranslation('settings');
  const { name, url, uses } = INFO[tool.id];
  const [path, setPath] = useState(tool.savedPath ?? '');
  const [changing, setChanging] = useState(false);
  // A program that was found needs no path, so the box waits behind a button.
  const showPath = !tool.found || changing;
  const save = useMutation({ mutationFn: (value: string | null) => saveToolPath(tool.id, value), onSuccess: next => { onSaved(next); setChanging(false); } });
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <li className="space-y-2 px-5 py-4">
      <div className="flex items-center justify-between gap-4">
        <ToolName name={name} found={tool.found} status={tool.found ? t('processingTools.found', { version: tool.version }) : t('processingTools.notFound')} quiet={quiet} />
        {tool.found && (
          <Button variant="secondary" size="sm" aria-expanded={changing} aria-label={`${t('processingTools.changePath')}: ${name}`} onClick={() => setChanging(open => !open)}>
            {t('processingTools.changePath')}
          </Button>
        )}
      </div>
      <p className={`text-xs ${quiet}`}>{t(`processingTools.${uses}`)}</p>
      {tool.path && <p className={`break-all font-mono text-xs ${quiet}`}>{tool.path}</p>}
      {showPath && <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); save.mutate(path.trim() || null); }}>
        <input
          aria-label={t('processingTools.pathLabel', { name })}
          placeholder={t('processingTools.pathPlaceholder')}
          value={path}
          onChange={e => setPath(e.target.value)}
          className={`${getInputClass(isDark)} min-w-0 flex-1`}
        />
        <Button type="submit" variant="secondary" size="sm" disabled={save.isPending || path.trim() === (tool.savedPath ?? '')}>
          {t('processingTools.save')}
        </Button>
        {!tool.found && <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-accent-500 hover:underline">
          {t('processingTools.download')}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </a>}
      </form>}
      {save.isError && <p role="alert" className="text-xs text-red-500">{save.error.message}</p>}
    </li>
  );
}
