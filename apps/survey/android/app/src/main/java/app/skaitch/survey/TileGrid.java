package app.skaitch.survey;

import java.util.ArrayList;
import java.util.List;

/**
 * Capture tiles (ADR 0024): walls, floor and ceiling cut into squares of about a metre, each painted
 * by the images that show it well. No Android classes here, so it is tested on its own.
 */
final class TileGrid {
    /** Pixels on each side of a tile's picture. */
    static final int N = 48;
    /** A tile counts as seen once this share of it was painted. */
    static final float ENOUGH = 0.75f;
    /** Beyond these an image shows too little detail: distance, and slant from facing the surface. */
    static final double MAX_DISTANCE_M = 3, MIN_FACING = Math.cos(Math.toRadians(65));

    interface Picture {
        /** Opaque colour of a pixel of the stored image. */
        int color(int u, int v);
    }

    static final class Tile {
        /** Wall by polygon edge, or FLOOR, or CEILING; column along a wall. */
        final int surface, column;
        /** First corner and the two sides from it, in the plan: x, y, height. */
        final double[] origin, u, v, normal;
        final List<String> images = new ArrayList<>();
        private final int[] pixels = new int[N * N];
        private final float[] quality = new float[N * N];
        private int painted;
        /** Replaced, never changed, after each image: safe to read from other threads. */
        volatile int[] picture;
        volatile float seen;

        Tile(int surface, int column, double[] origin, double[] u, double[] v, double[] normal) {
            this.surface = surface;
            this.column = column;
            this.origin = origin;
            this.u = u;
            this.v = v;
            this.normal = normal;
        }

        double[] at(double a, double b) {
            double[] p = new double[3];
            for (int k = 0; k < 3; k++) p[k] = origin[k] + a * u[k] + b * v[k];
            return p;
        }

        /** Whether a camera (plan x, y, height) is on the room's side of it. */
        boolean faces(double[] camera) {
            double k = 0;
            for (int i = 0; i < 3; i++) k += (camera[i] - origin[i]) * normal[i];
            return k > 0;
        }

        boolean done() {
            return seen >= ENOUGH;
        }
    }

    enum View { GOOD, TOO_FAR, TOO_SLANTED, HIDDEN }

    static final int FLOOR = -1, CEILING = -2;
    final List<Tile> tiles = new ArrayList<>();
    final int[] columns;
    private final double[][] polygon;
    /** By edge of the polygon: an open side (ADR 0026) has nothing to film and hides nothing. */
    private final boolean[] open;

    TileGrid(double[][] polygon, double height) {
        this(polygon, height, new boolean[polygon.length]);
    }

    TileGrid(double[][] polygon, double height, boolean[] open) {
        this.polygon = polygon;
        this.open = open;
        columns = new int[polygon.length];
        int rows = pieces(height), longest = 0;
        for (int i = 0; i < polygon.length; i++) {
            double[] a = polygon[i], b = polygon[(i + 1) % polygon.length];
            double length = length(i), dx = (b[0] - a[0]) / length, dy = (b[1] - a[1]) / length;
            if (length > length(longest)) longest = i;
            if (open[i]) continue;
            columns[i] = pieces(length);
            double w = length / columns[i], h = height / rows;
            for (int c = 0; c < columns[i]; c++) for (int r = 0; r < rows; r++) {
                tiles.add(new Tile(i, c, new double[] { a[0] + dx * w * c, a[1] + dy * w * c, h * r },
                    new double[] { dx * w, dy * w, 0 }, new double[] { 0, 0, h }, new double[] { -dy, dx, 0 }));
            }
        }
        // Floor and ceiling squares follow the longest wall.
        double[] a = polygon[longest], b = polygon[(longest + 1) % polygon.length];
        double dx = (b[0] - a[0]) / length(longest), dy = (b[1] - a[1]) / length(longest);
        double s0 = Double.MAX_VALUE, t0 = s0, s1 = -s0, t1 = -s0;
        for (double[] p : polygon) {
            double s = p[0] * dx + p[1] * dy, t = -p[0] * dy + p[1] * dx;
            s0 = Math.min(s0, s); s1 = Math.max(s1, s);
            t0 = Math.min(t0, t); t1 = Math.max(t1, t);
        }
        int across = pieces(s1 - s0), along = pieces(t1 - t0);
        double w = (s1 - s0) / across, d = (t1 - t0) / along;
        for (int i = 0; i < across; i++) for (int j = 0; j < along; j++) {
            double s = s0 + w * i, t = t0 + d * j, sm = s + w / 2, tm = t + d / 2;
            if (!CaptureMath.inside(new double[] { sm * dx - tm * dy, sm * dy + tm * dx }, polygon)) continue;
            for (int surface : new int[] { FLOOR, CEILING }) {
                tiles.add(new Tile(surface, 0, new double[] { s * dx - t * dy, s * dy + t * dx, surface == FLOOR ? 0 : height },
                    new double[] { dx * w, dy * w, 0 }, new double[] { -dy * d, dx * d, 0 }, new double[] { 0, 0, surface == FLOOR ? 1 : -1 }));
            }
        }
    }

    private static int pieces(double length) {
        return Math.max(1, (int) Math.round(length));
    }

    private double length(int wall) {
        double[] a = polygon[wall], b = polygon[(wall + 1) % polygon.length];
        return Math.hypot(b[0] - a[0], b[1] - a[1]);
    }

    /** How a point of a tile is seen from a camera, both in the plan (x, y, height). */
    private View view(double[] camera, double[] point, double[] normal, int surface) {
        double x = camera[0] - point[0], y = camera[1] - point[1], z = camera[2] - point[2], d = Math.sqrt(x * x + y * y + z * z);
        double facing = (x * normal[0] + y * normal[1] + z * normal[2]) / d;
        if (facing <= 0) return View.HIDDEN;
        for (int i = 0; i < polygon.length; i++) if (i != surface && !open[i] && blocks(i, camera, point)) return View.HIDDEN;
        return d > MAX_DISTANCE_M ? View.TOO_FAR : facing < MIN_FACING ? View.TOO_SLANTED : View.GOOD;
    }

    /** A wall blocks the view only from its room side: one may film through an opening, from outside. */
    private boolean blocks(int wall, double[] c, double[] p) {
        double[] a = polygon[wall], b = polygon[(wall + 1) % polygon.length];
        double ex = b[0] - a[0], ey = b[1] - a[1], dx = p[0] - c[0], dy = p[1] - c[1], det = dx * ey - dy * ex;
        if (det <= 1e-12) return false;
        double k = ((a[0] - c[0]) * ey - (a[1] - c[1]) * ex) / det, along = ((a[0] - c[0]) * dy - (a[1] - c[1]) * dx) / det;
        return k > 1e-6 && k < 1 - 1e-6 && along >= 0 && along <= 1;
    }

    /**
     * Paints the tiles an image shows. `toCamera` is the column-major world-to-camera matrix of the
     * stored (unrotated) image; where images overlap, the closest and most frontal one wins.
     */
    void paint(String file, float[] toCamera, float[] focal, float[] principal, int width, int height, double[] camera, CaptureMath m, Picture picture) {
        for (Tile t : tiles) {
            float[] o = tracking(m, t.at(0, 0)), pu = tracking(m, t.at(1, 0)), pv = tracking(m, t.at(0, 1));
            int count = 0;
            for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) {
                float a = (i + 0.5f) / N, b = (j + 0.5f) / N;
                float x = o[0] + a * (pu[0] - o[0]) + b * (pv[0] - o[0]), y = o[1] + a * (pu[1] - o[1]) + b * (pv[1] - o[1]), z = o[2] + a * (pu[2] - o[2]) + b * (pv[2] - o[2]);
                float cz = toCamera[2] * x + toCamera[6] * y + toCamera[10] * z + toCamera[14];
                if (cz > -0.1f) continue;
                int u = Math.round(principal[0] - focal[0] * (toCamera[0] * x + toCamera[4] * y + toCamera[8] * z + toCamera[12]) / cz);
                int v = Math.round(principal[1] + focal[1] * (toCamera[1] * x + toCamera[5] * y + toCamera[9] * z + toCamera[13]) / cz);
                if (u < 0 || v < 0 || u >= width || v >= height) continue;
                double[] p = t.at(a, b);
                if (view(camera, p, t.normal, t.surface) != View.GOOD) continue;
                double dx = camera[0] - p[0], dy = camera[1] - p[1], dz = camera[2] - p[2], d2 = dx * dx + dy * dy + dz * dz;
                float q = (float) ((dx * t.normal[0] + dy * t.normal[1] + dz * t.normal[2]) / (d2 * Math.sqrt(d2)));
                count++;
                int k = j * N + i;
                if (q <= t.quality[k]) continue;
                if (t.quality[k] == 0) t.painted++;
                t.quality[k] = q;
                t.pixels[k] = picture.color(u, v);
            }
            if (count == 0) continue;
            if (count >= N * N / 10) t.images.add(file);
            t.picture = t.pixels.clone();
            t.seen = (float) t.painted / (N * N);
        }
    }

    private static float[] tracking(CaptureMath m, double[] p) {
        return m.toTracking(p, p[2]);
    }

    /** The tile a camera points at, whether or not it is seen well from there; null outside every tile. */
    Tile lookedAt(double[] camera, double[] direction) {
        Tile best = null;
        double nearest = Double.MAX_VALUE;
        for (Tile t : tiles) {
            double facing = direction[0] * t.normal[0] + direction[1] * t.normal[1] + direction[2] * t.normal[2];
            if (facing >= -1e-6) continue;
            double k = 0;
            for (int i = 0; i < 3; i++) k += (t.origin[i] - camera[i]) * t.normal[i];
            k /= facing;
            if (k <= 0 || k >= nearest) continue;
            double a = 0, b = 0, uu = 0, vv = 0;
            for (int i = 0; i < 3; i++) {
                double p = camera[i] + k * direction[i] - t.origin[i];
                a += p * t.u[i]; b += p * t.v[i]; uu += t.u[i] * t.u[i]; vv += t.v[i] * t.v[i];
            }
            if (a < 0 || b < 0 || a > uu || b > vv) continue;
            best = t;
            nearest = k;
        }
        return best;
    }

    View view(double[] camera, Tile t) {
        return view(camera, t.at(0.5, 0.5), t.normal, t.surface);
    }

    /**
     * Whether nothing more is asked for on a surface. Part of the ceiling is enough: it nearly always has
     * one finish, and filming it from below, with nothing else in view, makes tracking lose its position.
     */
    boolean enough(int surface) {
        int[] p = progress(surface);
        return surface == CEILING ? p[0] * 3 >= p[1] : p[0] == p[1];
    }

    /** Tiles seen and tiles in all, for one wall, the floor or the ceiling. */
    int[] progress(int surface) {
        int done = 0, all = 0;
        for (Tile t : tiles) if (t.surface == surface) {
            all++;
            if (t.done()) done++;
        }
        return new int[] { done, all };
    }

    /** Share of each wall's columns seen, to draw on the plan. */
    float[][] columnsSeen() {
        float[][] seen = new float[polygon.length][];
        for (int i = 0; i < seen.length; i++) seen[i] = new float[columns[i]];
        int[] count = new int[polygon.length];
        for (Tile t : tiles) if (t.surface >= 0) {
            if (t.column == 0) count[t.surface]++;
            if (t.done()) seen[t.surface][t.column]++;
        }
        for (int i = 0; i < seen.length; i++) for (int c = 0; c < seen[i].length; c++) seen[i][c] /= count[i];
        return seen;
    }
}
