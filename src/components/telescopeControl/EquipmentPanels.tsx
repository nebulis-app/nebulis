/** Focus and camera: the flyouts beside the picture. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatTemp } from './ops/helpers';
import { useTempUnit } from '../../hooks/useTempUnit';
import { Camera, Focus } from 'lucide-react';
import { SessionPanel } from '../ui/Panel';
import { focusSeestar, setSeestarGain, type SeestarStatus } from '../../lib/api/seestarControl';
import { buttonClasses, inputClasses } from './styles';
import { AutofocusControls } from './TuningControls';
import type { RunCommand } from './MountPanel';

interface SectionProps {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  status: SeestarStatus;
  disabled: boolean;
  run: RunCommand;
  /** Classes for the panel, so it can lie over the picture. */
  className?: string;
  /** A close button for the heading row. */
  close?: React.ReactNode;
  /** Which camera the picture shows, offered at the top of the Camera panel. */
  sources?: React.ReactNode;
}

const FOCUS_STEPS = [-100, -10, 10, 100] as const;
const CAMERA_STATE_KEYS = ['idle', 'waiting', 'exposing', 'reading', 'download', 'error'] as const;

const Label = ({ isDark, children }: { isDark: boolean; children: React.ReactNode }) => (
  <dt className={isDark ? 'text-slate-400' : 'text-slate-500'}>{children}</dt>
);

export function FocusPanel({ isDark, id, status, disabled, imaging = false, run, className, close }: SectionProps & { imaging?: boolean }) {
  const { t } = useTranslation('settings');
  const { focuser, limits, camera } = status;
  const max = limits.focuserMax;
  const usable = focuser.connected && !disabled && max !== null && focuser.position !== null;
  const [target, setTarget] = useState('');
  const targetValue = Number(target);
  const targetValid = target.trim() !== '' && Number.isInteger(targetValue) && max !== null && targetValue >= 0 && targetValue <= max;

  const position = focuser.position;
  function moveBy(delta: number) {
    if (position === null || max === null) return;
    run(() => focusSeestar(id, Math.min(max, Math.max(0, position + delta))));
  }

  return (
    <SessionPanel
      title={t('telescopeControl.focus.title')}
      icon={Focus}
      className={className}
      aside={(focuser.isMoving || close) ? (
        <div className="flex items-center justify-end gap-2">
          {focuser.isMoving && <span className="text-xs text-accent-500">{t('telescopeControl.focus.moving')}</span>}
          {close}
        </div>
      ) : undefined}
    >
      <div className="space-y-2.5">
        <p className="font-display tabular-nums text-lg">
          {focuser.position === null ? '-' : focuser.position}
          {max !== null && <span className="text-sm opacity-60"> / {max}</span>}
        </p>
        {max !== null && focuser.position !== null && (
          <div
            role="progressbar"
            aria-label={t('telescopeControl.focus.title')}
            aria-valuemin={0}
            aria-valuemax={max}
            aria-valuenow={focuser.position}
            className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
          >
            <div className="h-full bg-accent-500" style={{ width: `${(focuser.position / max) * 100}%` }} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {FOCUS_STEPS.map(step => (
            <button key={step} type="button" disabled={!usable} className={buttonClasses(isDark)} onClick={() => moveBy(step)}>
              {step > 0 ? `+${step}` : step}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={max ?? undefined}
            value={target}
            onChange={e => setTarget(e.target.value)}
            aria-label={t('telescopeControl.focus.target')}
            placeholder={t('telescopeControl.focus.target')}
            className={`${inputClasses(isDark)} w-32`}
          />
          <button type="button" disabled={!usable || !targetValid} className={buttonClasses(isDark)} onClick={() => run(() => focusSeestar(id, targetValue))}>
            {t('telescopeControl.focus.go')}
          </button>
        </div>
        {focuser.connected && max === null && <p className="text-xs opacity-70">{t('telescopeControl.focus.unknownRange')}</p>}
        {/* Autofocus would fight a run that is stacking. */}
        {imaging ? <p className="border-t border-slate-700/30 pt-2 text-xs opacity-70">{t('telescopeControl.quick.autofocusBusy')}</p> : <AutofocusControls isDark={isDark} id={id} usable={usable && camera.connected} />}
      </div>
    </SessionPanel>
  );
}

export function CameraPanel({ isDark, id, status, disabled, run, className, close, sources }: SectionProps) {
  const { t } = useTranslation('settings');
  const tempUnit = useTempUnit();
  const { camera, limits } = status;
  const range = limits.camera;
  const usable = camera.connected && !disabled && range !== null;
  const [gain, setGain] = useState<string | null>(null);
  const shown = gain ?? (camera.gain === null ? '' : String(camera.gain));
  const gainValue = Number(shown);
  const gainValid = shown.trim() !== '' && range !== null && Number.isInteger(gainValue) && gainValue >= range.gainMin && gainValue <= range.gainMax;
  const stateKey = camera.state === null ? null : CAMERA_STATE_KEYS[camera.state] ?? null;

  return (
    <SessionPanel title={t('telescopeControl.camera.title')} icon={Camera} className={className} aside={close ? <div className="flex justify-end">{close}</div> : undefined}>
      <div className="space-y-3">
        {sources}
        <dl className="grid grid-cols-2 gap-3 text-sm">
          {/* The native channel does not report sensor temperature or camera state; do not draw a dash as if it were a reading. */}
          {camera.temperatureC !== null && (
            <div>
              <Label isDark={isDark}>{t('telescopeControl.camera.temperature')}</Label>
              <dd className="font-display tabular-nums">{formatTemp(camera.temperatureC, tempUnit, 1)}</dd>
            </div>
          )}
          {stateKey !== null && (
            <div>
              <Label isDark={isDark}>{t('telescopeControl.camera.state')}</Label>
              <dd>{t(`telescopeControl.camera.states.${stateKey}`)}</dd>
            </div>
          )}
          {camera.fanSpeed !== null && (
            <div>
              <Label isDark={isDark}>{t('telescopeControl.camera.fan')}</Label>
              <dd className="font-display tabular-nums">{camera.fanSpeed}</dd>
            </div>
          )}
          {limits.dewHeaterSupported && camera.dewHeaterOn !== null && (
            <div>
              <Label isDark={isDark}>{t('telescopeControl.camera.dewHeater')}</Label>
              <dd>{camera.dewHeaterOn ? t('telescopeControl.camera.on') : t('telescopeControl.camera.off')}</dd>
            </div>
          )}
        </dl>
        {range && (
          <div className="flex items-end gap-2">
            <label className="text-xs">
              <span className="mb-1 block opacity-70">{t('telescopeControl.camera.gain', { min: range.gainMin, max: range.gainMax })}</span>
              <input
                type="number"
                inputMode="numeric"
                min={range.gainMin}
                max={range.gainMax}
                value={shown}
                onChange={e => setGain(e.target.value)}
                className={`${inputClasses(isDark)} w-28`}
              />
            </label>
            <button
              type="button"
              disabled={!usable || !gainValid || gainValue === camera.gain}
              className={buttonClasses(isDark)}
              onClick={() => { run(() => setSeestarGain(id, gainValue)); setGain(null); }}
            >
              {t('telescopeControl.camera.setGain')}
            </button>
          </div>
        )}
      </div>
    </SessionPanel>
  );
}
