import { describe, expect, it } from 'vitest';
import { calibratePlan, positionPlan } from '@skaitch/ui/lib/planCalibration';

describe('plan calibration', () => {
  const plan = { x: 0, y: 0, scale: 0.01 };

  it('sets the scale from two points and their real distance, keeping the plan corner in place', () => {
    const next = calibratePlan(plan, [2, 1], [4, 1], 4)!;
    expect(next.scale).toBeCloseTo(0.02);
    expect(next.calibrationPoints).toEqual([[4, 2], [8, 2]]);
  });

  it('refuses a zero distance or two identical points', () => {
    expect(calibratePlan(plan, [1, 1], [3, 1], 0)).toBeNull();
    expect(calibratePlan(plan, [1, 1], [1, 1], 5)).toBeNull();
  });

  it('moves the plan so the clicked point lands on any typed coordinates', () => {
    const next = positionPlan({ ...plan, calibrationPoints: [[1, 1], [3, 1]] }, [11.7, 8.4], [5, -2.5]);
    expect(next.x).toBeCloseTo(-6.7);
    expect(next.y).toBeCloseTo(-10.9);
    expect(next.calibrationPoints![0][0]).toBeCloseTo(-5.7);
    expect(next.calibrationPoints![0][1]).toBeCloseTo(-9.9);
  });
});
