import { describe, expect, test } from 'bun:test';
import { videoFrameSampleTimes } from '../src/lib/prepare-generation-images';

describe('spin video reference sampling', () => {
  test('covers a complete turn evenly without repeating its endpoint', () => {
    expect(videoFrameSampleTimes(10)).toEqual([0, 2, 4, 6, 8]);
  });

  test('spreads a reduced reference budget over the recording', () => {
    expect(videoFrameSampleTimes(12, 3)).toEqual([0, 4, 8]);
    expect(videoFrameSampleTimes(12, 1)).toEqual([0]);
  });

  test('supports short decodable videos without collapsing to a single frame', () => {
    const times = videoFrameSampleTimes(.5);
    expect(times).toEqual([0, .1, .2, .3, .4]);
    expect(new Set(times).size).toBe(5);
    expect(times.every(time => time < .5)).toBe(true);
  });

  test('rejects unreadable video duration with recording guidance', () => {
    for (const duration of [0, -1, NaN, Infinity, -Infinity]) {
      expect(() => videoFrameSampleTimes(duration)).toThrow('Try a new recording');
    }
  });

  test('rejects invalid reference limits', () => {
    for (const limit of [0, -1, 1.5, 6, NaN, Infinity]) {
      expect(() => videoFrameSampleTimes(10, limit)).toThrow('between one and five');
    }
  });
});
