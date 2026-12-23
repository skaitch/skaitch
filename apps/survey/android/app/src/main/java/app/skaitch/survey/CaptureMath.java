package app.skaitch.survey;

/**
 * Same alignment as packages/core/src/survey/capture.ts, needed here to draw the room over the
 * camera while filming. Keep both in step: CaptureMathTest and survey-capture.test.ts share cases.
 */
final class CaptureMath {
    final double cos, sin, tx, ty, floorY;

    /** a, b: plan corners (x, y). A, B: the same corners in tracking space (x, y up, z). */
    CaptureMath(double[] a, double[] b, float[] A, float[] B) {
        double angle = Math.atan2(-(B[2] - A[2]), B[0] - A[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
        cos = Math.cos(angle);
        sin = Math.sin(angle);
        double mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        tx = (A[0] + B[0]) / 2.0 - (mx * cos - my * sin);
        ty = -(A[2] + B[2]) / 2.0 - (mx * sin + my * cos);
        floorY = (A[1] + B[1]) / 2.0;
    }

    float[] toTracking(double[] p, double height) {
        return new float[] {
            (float) (p[0] * cos - p[1] * sin + tx), (float) (floorY + height), (float) -(p[0] * sin + p[1] * cos + ty),
        };
    }

    /** Plan position (x, y) of a tracking-space point. */
    double[] toPlan(float[] p) {
        double x = p[0] - tx, y = -p[2] - ty;
        return new double[] { x * cos + y * sin, -x * sin + y * cos };
    }

    /** Same, with the height above the floor. */
    double[] toPlan3(float[] p) {
        double[] at = toPlan(p);
        return new double[] { at[0], at[1], p[1] - floorY };
    }

    /** A tracking-space direction expressed in the plan: x, y, up. */
    double[] directionToPlan(float[] d) {
        return new double[] { d[0] * cos - d[2] * sin, -d[0] * sin - d[2] * cos, d[1] };
    }

    static boolean inside(double[] p, double[][] polygon) {
        boolean in = false;
        for (int i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
            double[] a = polygon[i], b = polygon[j];
            if ((a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) in = !in;
        }
        return in;
    }

    /**
     * Two corners taken one for the other put the room behind the wall they share. Whoever films is
     * inside the room: if only exchanging them brings the camera inside, they were exchanged.
     */
    static boolean exchanged(double[][] polygon, int[] corners, float[] A, float[] B, float[] camera) {
        double[] a = polygon[corners[0]], b = polygon[corners[1]];
        return !inside(new CaptureMath(a, b, A, B).toPlan(camera), polygon)
            && inside(new CaptureMath(b, a, A, B).toPlan(camera), polygon);
    }

    /** Aimed distance too far from the plan's: more than 10 cm and more than 5 %. */
    static boolean farFromPlan(double aimed, double planned) {
        return Math.abs(aimed - planned) > Math.max(0.10, 0.05 * planned);
    }

    /**
     * How much of the camera picture, 0 to 1 across and down, a screen filled by it shows. Below 1
     * on one side the rest is cut off, though saved: zooming out to that value shows it all.
     */
    static float[] visibleShare(int screenWidth, int screenHeight, int pictureLong, int pictureShort) {
        float screen = (float) screenWidth / screenHeight;
        float picture = screenWidth < screenHeight ? (float) pictureShort / pictureLong : (float) pictureLong / pictureShort;
        return screen < picture ? new float[] { screen / picture, 1 } : new float[] { 1, picture / screen };
    }

    /**
     * Which horizontal plane is most likely the floor, or -1: well below the camera, so that a worktop
     * never is, and the largest. Not the lowest: shiny tiles reflect planes that lie under the floor.
     */
    static int floor(double[] levels, double[] areas, double cameraY) {
        int best = -1;
        for (int i = 0; i < levels.length; i++)
            if (cameraY - levels[i] >= MIN_FLOOR_BELOW_M && (best < 0 || areas[i] > areas[best])) best = i;
        return best;
    }

    static final double MIN_FLOOR_BELOW_M = 1;

    /**
     * How far to move the level of the planes two rays were aimed at (floor or ceiling) for the points to
     * be as far apart as the plan says. The result does not depend on the level first supposed, and is
     * far more precise than a detected floor. NaN when no level does, or the distance says too little of it.
     */
    static double levelShift(float[] o1, float[] d1, double level1, float[] o2, float[] d2, double level2, double planned) {
        double k1 = (level1 - o1[1]) / d1[1], k2 = (level2 - o2[1]) / d2[1];
        double ax = o2[0] + k2 * d2[0] - o1[0] - k1 * d1[0], az = o2[2] + k2 * d2[2] - o1[2] - k1 * d1[2];
        double bx = d2[0] / d2[1] - d1[0] / d1[1], bz = d2[2] / d2[1] - d1[2] / d1[1];
        double a = bx * bx + bz * bz, b = 2 * (ax * bx + az * bz), c = ax * ax + az * az - planned * planned, q = b * b - 4 * a * c;
        if (a < 1e-9 || q < 0) return Double.NaN;
        double best = Double.NaN;
        for (double sign : new double[] { -1, 1 }) {
            double s = (-b + sign * Math.sqrt(q)) / (2 * a);
            // Both points must stay ahead of the camera.
            if ((level1 + s - o1[1]) / d1[1] <= 0 || (level2 + s - o2[1]) / d2[1] <= 0) continue;
            // Metres of distance per metre of level, there.
            if (Math.abs(2 * a * s + b) / (2 * planned) < 0.5) continue;
            if (Double.isNaN(best) || Math.abs(s) < Math.abs(best)) best = s;
        }
        return best;
    }

    /** Whether a detected plane of a fair size confirms this floor level. */
    static boolean confirmed(double floorY, double[] levels, double[] areas) {
        for (int i = 0; i < levels.length; i++) if (areas[i] >= 0.2 && Math.abs(levels[i] - floorY) <= 0.15) return true;
        return false;
    }

    static double horizontalDistance(float[] a, float[] b) {
        return Math.hypot(a[0] - b[0], a[2] - b[2]);
    }

    /**
     * Floor point below the corner a ray aims at: looking down, the corner is seen on the floor;
     * looking up, on the ceiling, whose height above the floor is known. Furniture often hides the
     * former. Null when the ray is too level or the corner too far.
     */
    static float[] aimCorner(float[] origin, float[] direction, float floorY, double ceiling, float maxDistance) {
        float y = direction[1] < 0 ? floorY : (float) (floorY + ceiling);
        if (Math.abs(direction[1]) < 0.02f) return null;
        float k = (y - origin[1]) / direction[1];
        if (k <= 0) return null;
        float[] hit = { origin[0] + k * direction[0], floorY, origin[2] + k * direction[2] };
        return horizontalDistance(origin, hit) > maxDistance ? null : hit;
    }
}
