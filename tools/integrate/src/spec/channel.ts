/**
 * Tracks in a channel, the free strip between two columns of a pool or between two pools: which
 * of the lines that run along it takes which track, so that no two of them read as one
 * (`layout.ts`, M6 S3c §3.2). A channel's lines come in from its near side or its far side, at a
 * position along it, run along their track and leave at another position.
 */

/** Positions closer than this count as the same. */
export const TOUCH = 7;

/** Positions in use, whole numbers, and whether another one keeps clear of them all. */
export class Places {
  readonly #used = new Set<number>();

  add(at: number): void {
    for (let d = 1 - TOUCH; d < TOUCH; d++) this.#used.add(at + d);
  }

  free(at: number): boolean {
    return !this.#used.has(at);
  }
}

/** Lines that share one track: from one source or into one target, or a single one. */
export interface Net {
  id: string;
  /** Where its lines meet the channel's near side, its far side, and what else they run to. */
  near: number[];
  far: number[];
  reach: number[];
  /** The side whose half keeps `reach` when the net is split. */
  reachWith: 'near' | 'far';
  /** Whether it must take two tracks (a line that would else lie on another one). */
  split?: boolean;
  /** Whether no other net may use its track (a label stands on it). */
  alone?: boolean;
  /** Counted from the near side; set by {@link assignTracks}. */
  track: number;
  /** A net split in two: the far half's track and where along the channel the halves meet. */
  jog?: { track: number; at: number };
}

/** A net, or one half of a split one. */
interface Part {
  net: Net;
  half: 'whole' | 'near' | 'far';
  near: number[];
  far: number[];
  reach: number[];
  /** Parts that take a track nearer to the near side. */
  after: Set<Part>;
  state: 'open' | 'waiting' | 'placed';
  track: number;
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
const from = (p: Net): number => mean(p.near.length > 0 ? p.near : p.reach);
const to = (p: Net): number => mean(p.far.length > 0 ? p.far : p.reach);

/**
 * Gives every net its track and returns how many tracks they take.
 *
 * - Where one net comes in from the near side and another from the far side at the same position,
 *   the first takes the nearer track: their lines would lie on each other between the tracks.
 * - Nets that wait for each other that way (two lines that swap their rows) are untied by
 *   splitting one: it runs to a free position in between and changes to a second track there.
 * - Nets that overlap along the channel take different tracks.
 * - Else lines that run down come first, the lowest of them in front, then those that run up, the
 *   highest in front, which crosses the fewest; ties go by id.
 *
 * @param lines positions along the channel where something else crosses it: no net changes its
 *   track there
 */
export function assignTracks(nets: readonly Net[], lines: readonly number[]): number {
  const down = (n: Net): boolean => to(n) > from(n);
  const parts = [...nets]
    .sort(
      (a, b) =>
        Number(down(b)) - Number(down(a)) ||
        (down(a) ? from(b) - from(a) : from(a) - from(b)) ||
        (a.id < b.id ? -1 : 1),
    )
    .map((net): Part => {
      const { near, far, reach } = net;
      return { net, half: 'whole', near, far, reach, after: new Set(), state: 'open', track: 0 };
    });

  const cell = (v: number): number => Math.floor(v / TOUCH);
  const nearAt = new Map<number, { v: number; p: Part }[]>();
  for (const p of parts) {
    for (const v of p.near) {
      const list = nearAt.get(cell(v));
      if (list === undefined) nearAt.set(cell(v), [{ v, p }]);
      else list.push({ v, p });
    }
  }
  for (const p of parts) {
    for (const v of p.far) {
      for (const c of [cell(v) - 1, cell(v), cell(v) + 1]) {
        for (const q of nearAt.get(c) ?? []) {
          if (q.p !== p && Math.abs(v - q.v) < TOUCH) p.after.add(q.p);
        }
      }
    }
  }

  const used: { lo: number; hi: number }[][] = [];
  const place = (p: Part): void => {
    const alone = p.net.alone === true && p.half !== 'far';
    const all = [...p.near, ...p.far, ...p.reach];
    const lo = alone ? -Infinity : Math.min(...all);
    const hi = alone ? Infinity : Math.max(...all);
    let track = 0;
    for (const q of p.after) track = Math.max(track, q.track + 1);
    while (used[track]?.some((u) => u.lo < hi + TOUCH && lo < u.hi + TOUCH)) track++;
    while (used.length <= track) used.push([]);
    used[track]?.push({ lo, hi });
    p.track = track;
    p.state = 'placed';
    if (p.half === 'far' && p.net.jog !== undefined) p.net.jog.track = track;
    else p.net.track = track;
  };

  const crossed = new Places();
  for (const v of lines) crossed.add(v);
  for (const n of nets) for (const v of [...n.near, ...n.far]) crossed.add(v);
  /** Makes a part the near half of its net, which waits for no other, places it, and returns the far half. */
  const split = (p: Part): Part => {
    const { net } = p;
    const middle = Math.round((from(net) + to(net)) / 2);
    let d = 0;
    while (!crossed.free(middle + d) && !crossed.free(middle - d)) d += 2;
    const at = crossed.free(middle + d) ? middle + d : middle - d;
    crossed.add(at);
    net.jog = { track: 0, at };
    const [nearReach, farReach] = net.reachWith === 'near' ? [net.reach, []] : [[], net.reach];
    const second: Part = {
      net,
      half: 'far',
      near: [],
      far: net.far,
      reach: [at, ...farReach],
      after: new Set(p.after).add(p),
      state: 'waiting',
      track: 0,
    };
    Object.assign(p, {
      half: 'near',
      far: [],
      reach: [at, ...nearReach],
      after: new Set<Part>(),
    } satisfies Partial<Part>);
    place(p);
    return second;
  };

  // each part after those it waits for
  for (const first of parts) {
    if (first.state === 'placed') continue;
    first.state = 'waiting';
    const stack = [first.net.split === true ? split(first) : first];
    for (let p = stack.at(-1); p !== undefined; p = stack.at(-1)) {
      const next = [...p.after].find((q) => q.state !== 'placed');
      if (next === undefined) {
        place(p);
        stack.pop();
      } else if (next.state === 'waiting') {
        // they wait for each other
        stack[stack.indexOf(next)] = split(next);
      } else {
        next.state = 'waiting';
        stack.push(next.net.split === true ? split(next) : next);
      }
    }
  }
  return used.length;
}
