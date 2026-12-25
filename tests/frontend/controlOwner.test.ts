import { describe, expect, it } from 'vitest';
import { healthIsOfRun, pictureName } from '../../src/lib/controlOwner';

const at = (time: string) => `2026-12-22T${time}:00Z`;
const stopped = { running: false, target: 'M33', startedAt: at('01:00'), endedAt: at('02:10') };

describe('whose picture is on screen', () => {
  const base = { imageAt: at('02:10'), live: false, imaging: false, run: null, target: null, pointing: 'IC1158' };

  it('names the run that made it, not what the telescope points at now', () => {
    expect(pictureName({ ...base, run: stopped })).toBe('M33');
  });

  it('gives no name to an old picture nobody can place', () => {
    expect(pictureName(base)).toBeNull();
    expect(pictureName({ ...base, imageAt: at('00:30'), run: stopped })).toBeNull();
    expect(pictureName({ ...base, imageAt: null })).toBeNull();
  });

  it('names the running target once the picture is of this run', () => {
    expect(pictureName({ ...base, live: true, imaging: true, run: { ...stopped, running: true, endedAt: null, target: 'M106' } })).toBe('M106');
  });

  it('takes the name of the frames landing on the share at the same time', () => {
    const target = { targetName: 'NGC 925', objectId: 'NGC925', session: { lastFrameAt: at('02:09') } };
    expect(pictureName({ ...base, target })).toBe('NGC 925');
    expect(pictureName({ ...base, target: { ...target, session: { lastFrameAt: at('01:20') } } })).toBeNull();
  });

  it('uses where it points only while the telescope is imaging there', () => {
    expect(pictureName({ ...base, live: true, imaging: true })).toBe('IC1158');
    expect(pictureName({ ...base, live: true, imaging: false })).toBeNull();
  });
});

describe('whose star health is on screen', () => {
  const run = { target: 'M106', startedAt: at('03:00') };

  it('is not the new run\'s while every frame is older than it', () => {
    expect(healthIsOfRun({ target: 'Triangulum Galaxy', frames: [{ at: at('02:10') }] }, run)).toBe(false);
    expect(healthIsOfRun({ target: 'M33', frames: [{ at: at('03:05') }] }, run)).toBe(false);
  });

  it('is the run\'s once its frames are in, and stays through a restart on the same object', () => {
    expect(healthIsOfRun({ target: 'Whale and Hockey Stick', frames: [{ at: at('02:10') }, { at: at('03:01') }] }, run)).toBe(true);
    expect(healthIsOfRun({ target: 'M 106', frames: [{ at: at('02:10') }] }, run)).toBe(true);
    expect(healthIsOfRun({ target: 'M33', frames: [{ at: at('02:10') }] }, null)).toBe(true);
  });
});
