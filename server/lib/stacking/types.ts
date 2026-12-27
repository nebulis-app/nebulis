/** Types shared by the stacking engine. No logic, and nothing here may import the database, Express or `paths.ts`. */

/** The color filter pattern of a one-shot-color sensor, named by its top-left 2 x 2 cell, left to right, top to bottom. */
export type BayerPattern = 'RGGB' | 'BGGR' | 'GRBG' | 'GBRG';
export type RowOrder = 'TOP-DOWN' | 'BOTTOM-UP';

export interface FrameInfo {
  width: number;
  height: number;
  bitpix: 8 | 16 | 32 | -32 | -64;
  bzero: number;
  bscale: number;
  /** Null for a mono camera. */
  bayer: BayerPattern | null;
  /** 3 for a Bayer frame once debayered, 1 for a mono one. */
  channels: 1 | 3;
  exposureSec: number | null;
  dateObs: string | null;
  object: string | null;
  rowOrder: RowOrder | null;
  /** Where the pixels start in the file. */
  dataOffset: number;
}

export interface Rect { x: number; y: number; width: number; height: number }

/** Absolute paths of master FITS files. */
export interface CalibrationMasters { dark: string | null; flat: string | null }

export type FitsCard = [key: string, value: string | number | boolean, comment?: string];

export type StackErrorCode =
  | 'invalidFits' | 'unsupported' | 'tooFewFrames' | 'frameGone' | 'frameChanged'
  | 'noSpace' | 'libraryUnreachable' | 'objectGone' | 'writeFailed' | 'internal';

/** How a stack that ran out of frames got there. */
export interface FrameCounts { usable: number; unreadable: number; total: number }

/** `detail` is for the log and the report (a file name, a system message); the client words the code. */
export class StackingError extends Error {
  readonly code: StackErrorCode;
  readonly detail: string | undefined;
  readonly frames: FrameCounts | undefined;
  constructor(code: StackErrorCode, detail?: string, frames?: FrameCounts) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'StackingError';
    this.code = code;
    this.detail = detail;
    this.frames = frames;
  }
}

/** Pixels that can be read a rectangle at a time: a file, or a file with its calibration applied. */
export interface PixelSource {
  readonly info: FrameInfo;
  read(rect: Rect, into: Float32Array): void;
}
