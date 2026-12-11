export const INTERVAL_OPTIONS = [
  { value: 0, labelKey: 'step3.interval.manual' },
  { value: 5, labelKey: 'step3.interval.every5' },
  { value: 15, labelKey: 'step3.interval.every15' },
  { value: 60, labelKey: 'step3.interval.everyHour' },
  { value: 360, labelKey: 'step3.interval.every6Hours' },
] as const;

/** A new install checks the telescope every hour. Manual only is still one choice away, and it is what
 *  a person gets by turning this off later in Settings. */
export const DEFAULT_IMPORT_INTERVAL_MINUTES = 60;
