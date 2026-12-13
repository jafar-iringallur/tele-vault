import { describe, expect, it } from 'vitest';
import { l2Normalize } from './math';
import { suggestPairs, type SuggestGroup } from './suggest';
import type { Face } from './types';

const face = (id: string, v: number[]): Face => ({
  faceID: id,
  box: { x: 0, y: 0, width: 0.3, height: 0.3 },
  landmarks: [],
  score: 0.95,
  blur: 300,
  embedding: l2Normalize(Float32Array.from(v)),
});
const group = (key: string, name: string, v: number[]): SuggestGroup => ({
  key,
  name,
  faces: [face(`${key}_1`, v), face(`${key}_2`, v), face(`${key}_3`, v)],
});

describe('suggestPairs', () => {
  it('suggests close groups, best first, and skips far ones', () => {
    const out = suggestPairs([
      group('a', '', [1, 0, 0]),
      group('b', '', [0.9, 0.3, 0]),
      group('c', '', [0.6, 0.8, 0]),
      group('d', '', [0, 0, 1]),
    ]);
    expect(out.map((p) => `${p.a}${p.b}`)).toEqual(['ab', 'bc']);
    expect(out[0]!.score).toBeGreaterThan(out[1]!.score);
  });

  it('never pairs two differently named people', () => {
    expect(suggestPairs([group('a', 'Sam', [1, 0, 0]), group('b', 'Alex', [1, 0.05, 0])])).toEqual(
      [],
    );
    expect(
      suggestPairs([group('a', 'Sam', [1, 0, 0]), group('b', 'sam', [1, 0.05, 0])]),
    ).toHaveLength(1);
    expect(suggestPairs([group('a', 'Sam', [1, 0, 0]), group('b', '', [1, 0.05, 0])])).toHaveLength(
      1,
    );
  });

  it('needs three clear faces in each group', () => {
    const small: SuggestGroup = {
      key: 's',
      name: '',
      faces: [face('s_1', [1, 0, 0]), face('s_2', [1, 0, 0])],
    };
    expect(suggestPairs([small, group('a', '', [1, 0, 0])])).toEqual([]);
  });

  it('asks for more when the bar is raised', () => {
    const gs = [group('a', '', [1, 0, 0]), group('b', '', [0.8, 0.6, 0])];
    expect(suggestPairs(gs)).toHaveLength(1);
    expect(suggestPairs(gs, 0.9)).toEqual([]);
  });

  it('ignores groups with no clear face', () => {
    const blurry: SuggestGroup = {
      key: 'x',
      name: '',
      faces: [{ ...face('x_1', [1, 0, 0]), blur: 10 }],
    };
    expect(suggestPairs([blurry, group('a', '', [1, 0, 0])])).toEqual([]);
  });
});
