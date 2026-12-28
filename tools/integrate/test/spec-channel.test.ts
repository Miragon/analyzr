// The tracks of a channel (src/spec/channel.ts, M6 S3c §3.2): which of the lines between two
// columns or two pools takes which track.
import { describe, expect, it } from 'vitest';

import { assignTracks, type Net } from '../src/spec/channel.ts';

const net = (id: string, near: number[], far: number[], rest: Partial<Net> = {}): Net => ({
  id,
  near,
  far,
  reach: [],
  reachWith: 'near',
  track: 0,
  ...rest,
});

describe('assignTracks', () => {
  it('puts nets that do not overlap along the channel on one track', () => {
    const nets = [net('a', [0], [20]), net('b', [40], [60])];
    expect(assignTracks(nets, [])).toBe(1);
    expect(nets.map((n) => n.track)).toEqual([0, 0]);
  });

  it('puts the net that comes in where another leaves in front of it', () => {
    // b leaves at 100, where a comes in: with b in front, as lines down come first, their lines
    // would lie on each other between the tracks
    const nets = [net('a', [100], [0]), net('b', [50], [100])];
    expect(assignTracks(nets, [])).toBe(2);
    expect(nets.map((n) => n.track)).toEqual([0, 1]);
    const apart = [net('a', [110], [0]), net('b', [50], [100])];
    expect(assignTracks(apart, [])).toBe(2);
    expect(apart.map((n) => n.track)).toEqual([1, 0]);
  });

  it('splits one of two nets that swap their places, away from every line across', () => {
    const nets = [net('a', [0], [100]), net('b', [100], [0])];
    expect(assignTracks(nets, [50])).toBe(3);
    const jogged = nets.filter((n) => n.jog !== undefined);
    expect(jogged).toHaveLength(1);
    const [a, b] = nets;
    if (a === undefined || b === undefined) throw new Error('two nets');
    const [whole, split] = a.jog === undefined ? [a, b] : [b, a];
    expect(split.track).toBeLessThan(whole.track);
    expect(split.jog?.track).toBeGreaterThan(whole.track);
    for (const taken of [0, 50, 100]) {
      expect(Math.abs((split.jog?.at ?? 0) - taken)).toBeGreaterThanOrEqual(7);
    }
  });

  it('gives a net with a label its track alone, and a net split on request two', () => {
    const labelled = [net('a', [0], [20], { alone: true }), net('b', [40], [60])];
    expect(assignTracks(labelled, [])).toBe(2);
    const straight = net('c', [30], [30], { split: true });
    expect(assignTracks([straight], [])).toBe(2);
    expect(straight.jog?.at).not.toBe(30);
  });
});
