import { describe, expect, it } from 'vitest';
import type { ItemsMap } from '@skaitch/core/types/ifc';
import { walkObstacles } from '../../../../../packages/ui/src/components/canvas/walkGeometry';

describe('walk obstacles', () => {
  const wall = { id: 'w', parentId: 's', type: 'Wall', geom: { x1: 0, y1: 1, x2: 4, y2: 1, thickness: 0.2 } };
  const door = { type: 'Door', geom: { wallId: 'w', width: 0.9, height: 2, t: 0.5 } };
  it('leaves room for a person through doors but blocks jambs and windows', () => {
    const blocked = walkObstacles({ w: wall, door } as unknown as ItemsMap, 's');
    expect(blocked(2,-1)).toBe(false);
    expect(blocked(2.4,-1)).toBe(true);
    expect(blocked(3,-0.75)).toBe(true);
    expect(blocked(3,-0.7)).toBe(false);
    const window = { ...door, type: 'Window' };
    expect(walkObstacles({ w: wall, window } as unknown as ItemsMap, 's')(2,-1)).toBe(true);
  });
  it('maps plan Y to negative Z and ignores other storeys', () => {
    const items = { w: { ...wall, geom: { ...wall.geom, y2: 5 } } } as unknown as ItemsMap;
    expect(walkObstacles(items,'s')(2,-3)).toBe(true);
    expect(walkObstacles(items,'s')(2,3)).toBe(false);
    expect(walkObstacles(items,'upstairs')(2,-3)).toBe(false);
  });
});
