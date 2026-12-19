type Point = [number, number];
interface PlanPlacement { x: number; y: number; scale: number }

/**
 * Calibrates the scale of a background plan from two clicked points (world coordinates under the
 * current calibration) and their real distance. Returns the new scale and the clicked points in
 * the new world coordinates.
 */
export function calibratePlan(plan: PlanPlacement, p1: Point, p2: Point, distance: number) {
  const ratio = distance / Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  if (!(distance > 0) || !Number.isFinite(ratio)) return null;
  // Scaling keeps the plan corner (plan.x, plan.y) in place.
  const scaled = (p: Point): Point => [plan.x + (p[0] - plan.x) * ratio, plan.y + (p[1] - plan.y) * ratio];
  const a = scaled(p1), b = scaled(p2);
  return { scale: plan.scale * ratio, calibrationPoints: [a, b] as [Point, Point] };
}

/** Moves a background plan so the clicked point (current world coordinates) lands on `target`. */
export function positionPlan(plan: PlanPlacement & { calibrationPoints?: Point[] }, point: Point, target: Point) {
  const dx = target[0] - point[0], dy = target[1] - point[1];
  return {
    x: plan.x + dx,
    y: plan.y + dy,
    calibrationPoints: plan.calibrationPoints?.map(p => [p[0] + dx, p[1] + dy] as Point),
  };
}
