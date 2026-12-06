/**
 * The few shapes the control path shares: the command error, the status the page reads, the autofocus state and a plan block.
 */

/** A command that cannot be done, with the HTTP status and the code the route sends back. */
export class ControlError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'ControlError';
  }
}

export interface SeestarLimits {
  camera: {
    width: number;
    height: number;
    gainMin: number;
    gainMax: number;
    exposureMinS: number;
    exposureMaxS: number;
  } | null;
  focuserMax: number | null;
  /** Rate limits (deg/s) per axis for nudging, or null when the mount does not report them. */
  axisMaxRate: { primary: number; secondary: number } | null;
  dewHeaterSupported: boolean;
}

export interface SeestarStatus {
  checkedAt: string;
  reachable: boolean;
  error: string | null;
  name: string | null;
  mount: {
    connected: boolean;
    tracking: boolean | null;
    slewing: boolean | null;
    atPark: boolean | null;
    atHome: boolean | null;
    /** J2000 hours, 0-24 (converted from the telescope's own coordinate system). */
    ra: number | null;
    /** J2000 degrees, -90 to 90. */
    dec: number | null;
  };
  camera: {
    connected: boolean;
    /** ASCOM CameraStates: 0 idle, 1 waiting, 2 exposing, 3 reading, 4 download, 5 error. */
    state: number | null;
    temperatureC: number | null;
    gain: number | null;
    fanSpeed: number | null;
    dewHeaterOn: boolean | null;
  };
  focuser: { connected: boolean; position: number | null; isMoving: boolean | null };
  filterWheel: { connected: boolean; position: number | null; names: string[] };
  limits: SeestarLimits;
}

export type AutofocusOutcome = 'focused' | 'unchanged' | 'no-stars' | 'cancelled' | 'no-minimum';

export interface AutofocusSample {
  position: number;
  /** Star size in pixels (of the half-size picture the Seestar's frames are measured on); null when too few stars. */
  fwhm: number | null;
  stars: number;
}

export interface AutofocusState {
  running: boolean;
  phase: 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
  outcome: AutofocusOutcome | null;
  samples: AutofocusSample[];
  startPosition: number | null;
  finalPosition: number | null;
  fwhmBefore: number | null;
  fwhmAfter: number | null;
  /** Seconds the run took. */
  durationS: number | null;
  startedAt: string | null;
  message: string | null;
}

/** One block of a night's plan, in the planner's terms. Shared by the native plan handoff and the legacy runner. */
export interface PlanRunBlock {
  sessionId: number;
  /** The firmware target id, when the block is not a planner session (a mosaic panel). */
  targetId?: number;
  objectId: string;
  objectName: string;
  /** J2000, decimal hours and degrees, as the planner stores them. */
  raHours: number;
  decDeg: number;
  startMs: number;
  endMs: number;
  /** The filter the block asks for ("LP", "IRCUT"), or null. */
  filter: string | null;
  /** What the block is shot through, for the Moon check; null is checked as broadband. */
  band?: 'broadband' | 'narrowband' | null;
  /** The session's saved framing JSON; a native mosaic is read from its `nativeScale`. */
  framingSetup?: string | null;
  /** Whether the telescope's LP filter goes in for this block (`wantsLightPollutionFilter`). */
  lightPollutionFilter: boolean;
}
