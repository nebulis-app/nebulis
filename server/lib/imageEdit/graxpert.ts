/** Runs GraXpert on a FITS file scaled 0 to 1. */
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';

/** Denoising a large stack without a graphics processor takes many minutes. */
const TIMEOUT_MS = 45 * 60_000;

/**
 * `work` is a folder of the caller's own. GraXpert gets a preferences file from here, or it would use whatever was last
 * set in its app. The graphics processor is left off: with it, version 4.0.0 stopped while building its model on a Mac.
 * Returns the file it wrote.
 */
function run(program: string, command: string, settings: Record<string, unknown>, input: string, work: string): Promise<string> {
  const preferences = path.join(work, 'graxpert.json');
  fs.writeFileSync(preferences, JSON.stringify({ ...settings, ai_gpu_acceleration: false }));
  // GraXpert adds `.fits` to the name it is given.
  const output = path.join(work, 'graxpert-out');
  const args = ['-cli', '-cmd', command, '-gpu', 'false', '-preferences_file', preferences, '-output', output, input];
  return new Promise((resolve, reject) => {
    execFile(program, args, { timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true, cwd: work }, (error, _stdout, stderr) => {
      if (!error && fs.existsSync(`${output}.fits`)) { resolve(`${output}.fits`); return; }
      reject(new Error(`GraXpert failed: ${stderr.trim().split('\n').slice(-4).join(' | ') || error?.message || 'no output file'}`));
    });
  });
}

export function removeBackgroundWithGraxpert(program: string, input: string, work: string, smoothing: number): Promise<string> {
  return run(program, 'background-extraction', {
    background_points: [], interpol_type_option: 'AI', smoothing_option: smoothing, corr_type: 'Subtraction',
  }, input, work);
}

/** At full strength: how much of it is used is mixed in afterwards, without running GraXpert again. */
export function denoiseWithGraxpert(program: string, input: string, work: string): Promise<string> {
  return run(program, 'denoising', { denoise_strength: 1 }, input, work);
}
