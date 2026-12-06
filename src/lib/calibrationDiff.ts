/**
 * Words for why a calibration set does not fit some lights ("gain 120 instead of 100"), and for the set a hole asks
 * for ("300 s · gain 100 · offset 50 · −10 °C"). Shared by a night's calibration column and the Calibrations page.
 */
import type { TFunction } from 'i18next';
import type { CalibrationNeed, NearestCalibrationSet } from './api/library';

type Value = string | number | null;
const formatNumber = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10));
const show = (v: Value) => (v === null || v === '' ? '?' : typeof v === 'number' ? formatNumber(v) : v);
/** A temperature with a real minus sign, as the rest of the app writes them. */
const temp = (v: Value) => (typeof v === 'number' ? formatNumber(v).replace('-', '−') : show(v));

/** "gain 120 instead of 100", one per setting, joined. `t` is the library namespace. */
export function describeNearest(nearest: NearestCalibrationSet, t: TFunction): string {
  const parts = nearest.differs.map(d => t(`calibrations.differ.${d.field}`, {
    light: d.field === 'temperature' ? temp(d.light) : show(d.light),
    set: d.field === 'temperature' ? temp(d.set) : show(d.set),
  }));
  return t('calibrations.nearest', { bundle: nearest.bundle, differs: parts.join(', ') });
}

/** The settings of a set to shoot, in the order a capture app asks for them. */
export function needSettings(need: CalibrationNeed, t: TFunction): string[] {
  const out: string[] = [];
  if (need.kind === 'flat') {
    out.push(need.filter ? t('calibrations.needs.filter', { filter: need.filter }) : t('calibrations.needs.noFilter'));
    if (need.cameraAngleDeg !== null) out.push(`${formatNumber(need.cameraAngleDeg)}°`);
  }
  if (need.exposureSec !== null) out.push(`${formatNumber(need.exposureSec)} s`);
  if (need.gain !== null) out.push(t('calibrations.needs.gain', { gain: formatNumber(need.gain) }));
  if (need.offset !== null) out.push(t('calibrations.needs.offset', { offset: formatNumber(need.offset) }));
  if (need.binning !== null && need.binning !== 1) out.push(`bin ${need.binning}`);
  if (need.sensorTempC !== null) out.push(`${temp(need.sensorTempC)} °C`);
  return out;
}

/** The rig a set belongs to: the camera, and for flats the telescope and its focal length. */
export function needRig(need: CalibrationNeed): string {
  const telescope = need.kind === 'flat'
    ? [need.telescope, need.focalLengthMm !== null ? `${formatNumber(need.focalLengthMm)} mm` : null].filter(Boolean).join(' · ')
    : null;
  return [need.camera, telescope].filter(Boolean).join(' · ');
}
