package app.skaitch.survey;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CaptureMathTest {
    /** Heading 40°, origin (1.2, -0.7), floor at -1.4: the tracking space of survey-capture.test.ts. */
    private static float[] truth(double x, double y, double height) {
        double c = Math.cos(Math.toRadians(40)), s = Math.sin(Math.toRadians(40));
        return new float[] { (float) (x * c - y * s + 1.2), (float) (-1.4 + height), (float) -(x * s + y * c - 0.7) };
    }

    @Test
    public void recoversTheRoomFromTwoCorners() {
        CaptureMath m = new CaptureMath(new double[] { 4, 3 }, new double[] { 0, 0 }, truth(4, 3, 0), truth(0, 0, 0));
        assertArrayEquals(truth(4, 0, 2.5), m.toTracking(new double[] { 4, 0 }, 2.5), 1e-5f);
        assertArrayEquals(truth(0, 3, 0), m.toTracking(new double[] { 0, 3 }, 0), 1e-5f);
    }

    @Test
    public void aimsAtACornerOnTheFloorOrOnTheCeiling() {
        float[] eye = { 0, 0, 0 };
        // Floor 1.4 m below the eye, ceiling 2.5 m above the floor: 1.1 m above the eye.
        assertArrayEquals(new float[] { 0, -1.4f, -2.8f }, CaptureMath.aimCorner(eye, new float[] { 0, -1, -2 }, -1.4f, 2.5, 8), 1e-5f);
        assertArrayEquals(new float[] { 0, -1.4f, -2.8f }, CaptureMath.aimCorner(eye, new float[] { 0, 1.1f, -2.8f }, -1.4f, 2.5, 8), 1e-5f);
        assertNull(CaptureMath.aimCorner(eye, new float[] { 0, 0.01f, -1 }, -1.4f, 2.5, 8));
        assertNull(CaptureMath.aimCorner(eye, new float[] { 0, -0.05f, -1 }, -1.4f, 2.5, 8));
        // Eye above the stated ceiling: a wrong height, not a corner behind the camera.
        assertNull(CaptureMath.aimCorner(eye, new float[] { 0, 1, -1 }, -1.4f, 1.2, 8));
        assertEquals(5, CaptureMath.horizontalDistance(new float[] { 0, 9, 0 }, new float[] { 3, 0, 4 }), 1e-6);
    }

    @Test
    public void findsCornersTakenOneForTheOther() {
        double[][] room = { { 0, 0 }, { 4, 0 }, { 4, 3 }, { 0, 3 } };
        int[] corners = { 0, 1 };
        float[] camera = truth(2, 1.5, 1.5), beyond = truth(2, 5, 1.5);
        assertFalse(CaptureMath.exchanged(room, corners, truth(0, 0, 0), truth(4, 0, 0), camera));
        assertTrue(CaptureMath.exchanged(room, corners, truth(4, 0, 0), truth(0, 0, 0), camera));
        // Filming an open kitchen from the next room is not a mistake.
        assertFalse(CaptureMath.exchanged(room, corners, truth(0, 0, 0), truth(4, 0, 0), beyond));
    }

    /** First real trial: a kitchen of 3.60 by 2.90 m, where the ends of a 2.90 m wall were aimed at in place of P1–P2 (3.60 m). */
    @Test
    public void catchesTheMistakesOfTheFirstTrial() {
        double[][] room = { { 0, 0 }, { 3.6, 0 }, { 3.6, 2.9 }, { 0, 2.9 } };
        float[] first = { -0.330f, -1.416f, -2.043f }, second = { 1.849f, -1.416f, -0.344f }, camera = { -0.08f, 0.12f, -0.31f };
        assertTrue(CaptureMath.exchanged(room, new int[] { 0, 1 }, first, second, camera));
        assertTrue(CaptureMath.farFromPlan(CaptureMath.horizontalDistance(first, second), 3.6));
        assertFalse(CaptureMath.farFromPlan(3.54, 3.6));
    }

    @Test
    public void convertsBackToThePlan() {
        CaptureMath m = new CaptureMath(new double[] { 0, 0 }, new double[] { 4, 0 }, truth(0, 0, 0), truth(4, 0, 0));
        assertArrayEquals(new double[] { 3, 2 }, m.toPlan(truth(3, 2, 1)), 1e-5);
    }

    @Test
    public void knowsWhatTheScreenCutsOff() {
        assertArrayEquals(new float[] { 0.799f, 1 }, CaptureMath.visibleShare(1200, 2670, 1920, 1080), 1e-3f);
        assertArrayEquals(new float[] { 1, 1 }, CaptureMath.visibleShare(1080, 1920, 1920, 1080), 1e-6f);
        assertArrayEquals(new float[] { 1, 0.75f }, CaptureMath.visibleShare(1200, 1600, 1920, 1080), 1e-3f);
    }

    @Test
    public void takesTheFloorNotTheWorktopNorItsReflection() {
        // Phone at 1.55 m: a large worktop at 0.90 m, the floor, a plane mirrored below it.
        assertEquals(1, CaptureMath.floor(new double[] { -0.65, -1.55, -1.83 }, new double[] { 2.4, 1.2, 0.5 }, 0));
        assertEquals(-1, CaptureMath.floor(new double[] { -0.65 }, new double[] { 2.4 }, 0));
    }

    private static float[] towards(float[] eye, double x, double y, double z) {
        double dx = x - eye[0], dy = y - eye[1], dz = z - eye[2], n = Math.sqrt(dx * dx + dy * dy + dz * dz);
        return new float[] { (float) (dx / n), (float) (dy / n), (float) (dz / n) };
    }

    @Test
    public void findsTheLevelFromThePlannedDistance() {
        // Corners 2.90 m apart on a ceiling at 2.45 m, the phone near 1.55 m.
        float[] e1 = { 1.4f, 1.50f, 1.8f }, e2 = { 1.6f, 1.58f, 1.7f };
        float[] d1 = towards(e1, 0, 2.45, 0), d2 = towards(e2, 2.9, 2.45, 0);
        // Whatever the floor first supposed: 28 cm and 40 cm too low as in the kitchen trial, or too high.
        for (double wrong : new double[] { -0.40, -0.28, 0, 0.2 })
            assertEquals(-wrong, CaptureMath.levelShift(e1, d1, 2.45 + wrong, e2, d2, 2.45 + wrong, 2.9), 1e-3);
        double[] levels = { 0.02, -0.28 }, areas = { 1.2, 0.5 };
        assertTrue(CaptureMath.confirmed(0, levels, areas));
        // Ends of a 3.60 m wall expected instead: the floor would be where there is none.
        double shift = CaptureMath.levelShift(e1, d1, 2.45, e2, d2, 2.45, 3.6);
        assertTrue(shift > 0.2);
        assertFalse(CaptureMath.confirmed(shift, levels, areas));
        // One corner on the floor, the other on the ceiling, both levels 10 cm off.
        float[] down = towards(e1, 0, 0, 0);
        double mixed = CaptureMath.levelShift(e1, down, 0.1, e2, d2, 2.55, 2.9);
        assertTrue(Double.isNaN(mixed) || Math.abs(mixed + 0.1) < 1e-3);
    }
}
