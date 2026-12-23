package app.skaitch.survey;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class TileGridTest {
    private static final double[][] ROOM = { { 0, 0 }, { 4, 0 }, { 4, 3 }, { 0, 3 } };
    /** Tracking space laid on the plan: x stays, y becomes -z. */
    private static final CaptureMath SAME = new CaptureMath(new double[] { 0, 0 }, new double[] { 4, 0 }, new float[] { 0, 0, 0 }, new float[] { 4, 0, 0 });

    /** Level camera looking along plan +y (heading 0) or turned left by `heading` radians. */
    private static void paint(TileGrid g, double x, double y, double h, double heading) {
        float c = (float) Math.cos(heading), s = (float) Math.sin(heading), px = (float) x, py = (float) h, pz = (float) -y;
        // Inverse of a rotation about the vertical followed by the camera's position.
        float[] m = { c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, -(c * px - s * pz), -py, -(s * px + c * pz), 1 };
        g.paint("a.jpg", m, new float[] { 1000, 1000 }, new float[] { 1000, 1000 }, 2000, 2000, new double[] { x, y, h }, SAME, (u, v) -> 0xFF000000 | (u / 10) << 8 | v / 10);
    }

    private static float seen(TileGrid g, int surface) {
        float sum = 0;
        for (TileGrid.Tile t : g.tiles) if (t.surface == surface) sum += t.seen;
        return sum;
    }

    @Test
    public void cutsSurfacesIntoSquaresOfAboutAMetre() {
        TileGrid g = new TileGrid(ROOM, 2.5);
        assertArrayEquals(new int[] { 0, 4 * 3 }, g.progress(0));
        assertArrayEquals(new int[] { 0, 3 * 3 }, g.progress(1));
        assertArrayEquals(new int[] { 0, 12 }, g.progress(TileGrid.FLOOR));
        assertArrayEquals(new int[] { 0, 12 }, g.progress(TileGrid.CEILING));
    }

    @Test
    public void hasNothingToFilmOnAnOpenSide() {
        TileGrid g = new TileGrid(ROOM, 2.5, new boolean[] { false, true, false, false });
        assertArrayEquals(new int[] { 0, 0 }, g.progress(1));
        assertTrue(g.enough(1));
        assertEquals(0, g.columnsSeen()[1].length);
        assertArrayEquals(new int[] { 0, 4 * 3 }, g.progress(0));
    }

    @Test
    public void paintsTheWallInFrontAndNotTheOneBehind() {
        TileGrid g = new TileGrid(ROOM, 2.5);
        paint(g, 2, 1.5, 1.25, 0);
        assertTrue(seen(g, 2) > 5);
        assertEquals(0, seen(g, 0), 0);
        // Turned left by 90°: the wall at x = 0.
        paint(g, 1.5, 1.5, 1.25, Math.PI / 2);
        assertTrue(seen(g, 3) > 5);
        assertEquals(0, seen(g, 1), 0);
    }

    @Test
    public void keepsThePictureTheRightWayRound() {
        TileGrid g = new TileGrid(ROOM, 2.5);
        paint(g, 2, 1.5, 1.25, 0);
        for (TileGrid.Tile t : g.tiles) {
            if (t.surface != 2 || !t.done()) continue;
            int[] p = t.picture;
            int mid = TileGrid.N / 2 * TileGrid.N;
            // This wall runs towards -x, seen from the room: from right to left of the image.
            assertTrue((p[mid] >> 8 & 0xFF) > (p[mid + TileGrid.N - 1] >> 8 & 0xFF));
            // Rows go up the wall: down to up is a falling image row.
            assertTrue((p[0] & 0xFF) > (p[(TileGrid.N - 1) * TileGrid.N] & 0xFF));
            return;
        }
        throw new AssertionError("no tile seen");
    }

    @Test
    public void refusesViewsTooFarOrTooSlanted() {
        TileGrid g = new TileGrid(new double[][] { { 0, 0 }, { 4, 0 }, { 4, 8 }, { 0, 8 } }, 2.5);
        paint(g, 2, 1, 1.25, 0);
        assertEquals(0, seen(g, 2), 0);
        double[] eye = { 2, 1, 1.25 };
        TileGrid.Tile far = g.lookedAt(eye, new double[] { 0, 1, 0 }), side = g.lookedAt(eye, new double[] { 0.4, 1, 0 });
        assertEquals(2, far.surface);
        assertEquals(TileGrid.View.TOO_FAR, g.view(eye, far));
        assertEquals(1, side.surface);
        assertEquals(TileGrid.View.TOO_FAR, g.view(eye, side));
        assertEquals(TileGrid.View.TOO_SLANTED, g.view(new double[] { 3.5, 4, 1.25 }, g.lookedAt(new double[] { 3.5, 4, 1.25 }, new double[] { 0.25, 1, 0 })));
    }

    @Test
    public void wallsHideWhatIsBehindThemButNotFromOutside() {
        double[][] l = { { 0, 0 }, { 4, 0 }, { 4, 2 }, { 2, 2 }, { 2, 4 }, { 0, 4 } };
        TileGrid g = new TileGrid(l, 2.5);
        double[] eye = { 1, 3, 1.25 };
        for (TileGrid.Tile t : g.tiles) if (t.surface == 1) assertEquals(TileGrid.View.HIDDEN, g.view(eye, t));
        // Filming through the opening of the wall y = 0, from outside: the wall opposite is seen.
        TileGrid open = new TileGrid(new double[][] { { 0, 0 }, { 4, 0 }, { 4, 2 }, { 0, 2 } }, 2.5);
        double[] outside = { 2, -0.5, 1.25 };
        assertEquals(TileGrid.View.GOOD, open.view(outside, open.lookedAt(outside, new double[] { 0.05, 1, 0 })));
    }

    @Test
    public void coversEnoughCeilingWithoutLookingUp() {
        // A kitchen of 3.60 by 2.90 m: a turn on the spot, tilted up 25°, the top of the walls in view.
        double[][] kitchen = { { 0, 0 }, { 3.6, 0 }, { 3.6, 2.9 }, { 0, 2.9 } };
        TileGrid g = new TileGrid(kitchen, 2.45);
        assertFalse(g.enough(TileGrid.CEILING));
        for (int k = 0; k < 8; k++) tilted(g, 1.8, 1.45, 1.55, k * Math.PI / 4, Math.toRadians(25));
        assertTrue(g.enough(TileGrid.CEILING));
        assertFalse(g.enough(TileGrid.FLOOR));
    }

    /** Portrait picture of the phone: 71° high, 44° wide. */
    private static void tilted(TileGrid g, double x, double y, double h, double heading, double up) {
        double c = Math.cos(heading), s = Math.sin(heading), cu = Math.cos(up), su = Math.sin(up);
        double[] right = { c, 0, -s }, ahead = { -s * cu, su, -c * cu }, top = { s * su, cu, c * su }, p = { x, h, -y };
        float[] m = new float[16];
        for (int k = 0; k < 3; k++) {
            m[k * 4] = (float) right[k];
            m[k * 4 + 1] = (float) top[k];
            m[k * 4 + 2] = (float) -ahead[k];
            m[12] -= (float) (right[k] * p[k]);
            m[13] -= (float) (top[k] * p[k]);
            m[14] += (float) (ahead[k] * p[k]);
        }
        m[15] = 1;
        g.paint("b.jpg", m, new float[] { 1330, 1330 }, new float[] { 540, 960 }, 1080, 1920, new double[] { x, y, h }, SAME, (u, v) -> 0xFFFFFFFF);
    }
}
