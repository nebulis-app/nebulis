import { describe, it, expect } from 'vitest';
import { cameraAngleFromName, cameraAngleOf } from '../../server/lib/cameraAngle';

describe('camera angle of a frame', () => {
  it('reads the ASIAIR name, with a decimal point or the underscore some firmware writes', () => {
    expect(cameraAngleFromName('Light_NGC 869_60.0s_Bin1_None_gain100_20261201-190446_16.0deg_-8.0C_0001.fit')).toBe(16);
    expect(cameraAngleFromName('Light_NGC 869_60_0s_Bin1_None_gain100_20261201-190446_356_4deg_-8_0C_0001.fit')).toBe(356.4);
    expect(cameraAngleFromName('Light_M31_180.0s_Bin1_H_20260807-223833_0001.fit')).toBeNull();
  });

  it('takes the header over the name', () => {
    expect(cameraAngleOf({ ROTATOR: 15.8000001907349 }, 'Light_x_60.0s_Bin1_20261201-190446_16.0deg_0001.fit')).toBe(15.8);
    expect(cameraAngleOf({}, 'Light_x_60.0s_Bin1_20261201-190446_16.0deg_0001.fit')).toBe(16);
  });
});
