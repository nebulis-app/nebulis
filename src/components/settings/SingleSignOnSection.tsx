import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Loader2, PlugZap } from 'lucide-react';
import { getOidcSettings, saveOidcSettings, testOidcSettings, type OidcAdminView, type OidcTestResult } from '../../lib/api/oidc';
import { buildOidcSettingsBody, emailMatchIgnored, formFromView, isInsecureUrl, previewRedirectUri, type OidcForm } from '../../lib/oidcSettings';
import { InfoTooltip, Row, Sec, Toggle, getInputClass } from './SettingsUI';

/**
 * A text field on its own line: the label (with its help in an (i) tooltip) above, the box across the pane. The shared Row gives its control a third
 * of the width, which suits a switch but cuts off URLs and secrets.
 */
function FieldRow({ label, help, isDark, children }: { label: string; help?: string; isDark: boolean; children: ReactNode }) {
  return (
    <div data-setting-label={label} className={`px-5 py-4 border-b last:border-b-0 ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`}>
      <div className="flex items-center gap-1.5">
        <div className={`text-[0.8125rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{label}</div>
        {help && <InfoTooltip text={help} isDark={isDark} />}
      </div>
      <div className="mt-2.5">{children}</div>
    </div>
  );
}

/** Admin pane: the server's OIDC provider. Saved on its own (not with the page form), since the secret never comes back. */
export function SingleSignOnSection({ isDark }: { isDark: boolean }) {
  const { data: view, isPending } = useQuery({ queryKey: ['oidc-settings'], queryFn: getOidcSettings });
  if (isPending) return null;
  // Keyed by the saved values, so the form starts again from them after a save or a reload.
  return <SingleSignOnForm key={JSON.stringify(view ?? null)} isDark={isDark} view={view} />;
}

function SingleSignOnForm({ isDark, view }: { isDark: boolean; view: OidcAdminView | undefined }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const inputClass = getInputClass(isDark);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  const [form, setForm] = useState<OidcForm>(() => formFromView(view, origin));
  const [secret, setSecret] = useState('');
  const [copied, setCopied] = useState(false);
  const [testResult, setTestResult] = useState<OidcTestResult | null>(null);

  const set = <K extends keyof OidcForm>(key: K, value: OidcForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const save = useMutation({
    mutationFn: () => saveOidcSettings(buildOidcSettingsBody(form, secret)),
    onSuccess: (saved) => {
      setSecret('');
      queryClient.setQueryData(['oidc-settings'], saved);
      void queryClient.invalidateQueries({ queryKey: ['auth-status'] });
    },
  });
  const test = useMutation({
    mutationFn: () => testOidcSettings(buildOidcSettingsBody(form, secret)),
    onSuccess: setTestResult,
    onError: (err) => setTestResult({ ok: false, message: err instanceof Error ? err.message : String(err) }),
  });

  const redirectUri = previewRedirectUri(form.publicBaseUrl);
  const warningText = `px-5 pb-3 text-xs ${isDark ? 'text-amber-300' : 'text-amber-800'}`;
  // Turning it off, or pointing it at another provider, strands the accounts that have no password.
  const strands = !!view?.enabled && (!form.enabled || form.issuerUrl.trim() !== view.issuerUrl) && view.ssoOnlyAccounts > 0;
  const button = `inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-[0.8125rem] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 disabled:opacity-50`;

  return (
    <Sec title={t('sso.title')} description={t('sso.description')} isDark={isDark}>
      <Row label={t('sso.enabled')} isDark={isDark}>
        <Toggle checked={form.enabled} onChange={(v) => set('enabled', v)} label={t('sso.enabled')} />
      </Row>
      <FieldRow label={t('sso.issuerUrl')} help={t('sso.issuerUrlHelp')} isDark={isDark}>
        <input aria-label={t('sso.issuerUrl')} className={`${inputClass} w-full`} value={form.issuerUrl} onChange={(e) => set('issuerUrl', e.target.value)} spellCheck={false} />
      </FieldRow>
      {isInsecureUrl(form.issuerUrl) && (
        <div className={`mx-5 my-3 rounded-xl border px-4 py-3 text-xs ${isDark ? 'border-amber-800/70 bg-amber-950/30 text-amber-300' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>
          {t('sso.insecure')}
        </div>
      )}
      <FieldRow label={t('sso.clientId')} isDark={isDark}>
        <input aria-label={t('sso.clientId')} className={`${inputClass} w-full`} value={form.clientId} onChange={(e) => set('clientId', e.target.value)} spellCheck={false} autoComplete="off" />
      </FieldRow>
      <FieldRow label={t('sso.clientSecret')} help={view?.hasClientSecret ? t('sso.clientSecretSaved') : undefined} isDark={isDark}>
        <input aria-label={t('sso.clientSecret')}
          type="password"
          className={`${inputClass} w-full`}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder={view?.hasClientSecret ? '••••••••' : ''}
          autoComplete="new-password"
        />
      </FieldRow>
      <FieldRow label={t('sso.publicBaseUrl')} help={t('sso.publicBaseUrlHelp')} isDark={isDark}>
        <input aria-label={t('sso.publicBaseUrl')} className={`${inputClass} w-full`} value={form.publicBaseUrl} onChange={(e) => set('publicBaseUrl', e.target.value)} spellCheck={false} />
      </FieldRow>
      <FieldRow label={t('sso.redirectUri')} help={t('sso.redirectUriHelp')} isDark={isDark}>
        <div className="flex items-center gap-2">
          <input aria-label={t('sso.redirectUri')} readOnly value={redirectUri} onFocus={(e) => e.currentTarget.select()} className={`${inputClass} font-mono text-xs`} />
          <button
            type="button"
            disabled={!redirectUri}
            onClick={() => {
              void navigator.clipboard?.writeText(redirectUri).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className={`${button} shrink-0 ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-800 hover:bg-slate-200'}`}
            aria-label={t('sso.copy')}
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? t('sso.copied') : t('sso.copy')}
          </button>
        </div>
      </FieldRow>
      <FieldRow label={t('sso.buttonLabel')} isDark={isDark}>
        <input aria-label={t('sso.buttonLabel')} className={`${inputClass} w-full`} value={form.buttonLabel} maxLength={40} onChange={(e) => set('buttonLabel', e.target.value)} />
      </FieldRow>
      <FieldRow label={t('sso.scopes')} isDark={isDark}>
        <input aria-label={t('sso.scopes')} className={`${inputClass} w-full font-mono text-xs`} value={form.scopes} onChange={(e) => set('scopes', e.target.value)} spellCheck={false} />
      </FieldRow>
      {/* One group, so the warnings read as part of the switch above them and not the row below. */}
      <div className={`border-b [&>div]:border-b-0 ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`}>
        <Row label={t('sso.matchByEmail')} description={t('sso.matchByEmailHelp')} isDark={isDark}>
          <Toggle checked={form.matchByEmail} onChange={(v) => set('matchByEmail', v)} label={t('sso.matchByEmail')} />
        </Row>
        {form.matchByEmail && (
          <p className={warningText}>{emailMatchIgnored(form.issuerUrl) ? t('sso.matchByEmailHttp') : t('sso.matchByEmailWarning')}</p>
        )}
        {form.matchByEmail && (view?.accountsWithoutEmail ?? 0) > 0 && (
          <p className={`px-5 pb-3 text-xs ${isDark ? 'text-amber-300' : 'text-amber-800'}`}>
            {t('sso.noEmailNote', { count: view?.accountsWithoutEmail ?? 0 })}
          </p>
        )}
      </div>
      <Row label={t('sso.autoCreate')} description={t('sso.autoCreateHelp')} isDark={isDark}>
        <Toggle checked={form.autoCreate} onChange={(v) => set('autoCreate', v)} label={t('sso.autoCreate')} />
      </Row>

      {strands && (
        <p role="alert" className={warningText}>{t('sso.lockoutNote', { count: view?.ssoOnlyAccounts ?? 0 })}</p>
      )}

      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className={`${button} bg-action text-action-ink hover:bg-action-hover`}>
          {save.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
          {save.isPending ? t('sso.saving') : save.isSuccess ? t('sso.saved') : t('sso.save')}
        </button>
        <button
          type="button"
          onClick={() => test.mutate()}
          disabled={test.isPending || !form.issuerUrl}
          className={`${button} ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-800 hover:bg-slate-200'}`}
        >
          {test.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
          {test.isPending ? t('sso.testing') : t('sso.test')}
        </button>
        {testResult && (
          <span role="status" className={`text-xs ${testResult.ok ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : 'text-red-500'}`}>
            {testResult.ok ? t('sso.testOk', { issuer: testResult.issuer }) : t('sso.testFailed', { message: testResult.message })}
          </span>
        )}
        {save.isError && (
          <span role="alert" className="text-xs text-red-500">{save.error instanceof Error ? save.error.message : String(save.error)}</span>
        )}
      </div>
    </Sec>
  );
}
