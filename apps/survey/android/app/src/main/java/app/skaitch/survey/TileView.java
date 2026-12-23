package app.skaitch.survey;

import android.opengl.GLES20;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.util.IdentityHashMap;
import java.util.Map;

/**
 * Draws the tiles where they are in the room: behind the camera picture with what was filmed, like a
 * panorama being filled, then over it to darken what is still to film. Used on the GL thread only.
 */
final class TileView {
    private static final String VERTEX =
        "attribute vec3 p; attribute vec2 t; uniform mat4 vp; varying vec2 uv; void main() { gl_Position = vp * vec4(p, 1.0); uv = t; }";
    // Unpainted pixels are 0 everywhere, so smoothing leaves colours already multiplied by alpha.
    private static final String FRAGMENT =
        "precision mediump float; varying vec2 uv; uniform sampler2D pic; uniform vec4 flat_; uniform float filled;"
            + " void main() { vec4 c = texture2D(pic, uv) * filled; gl_FragColor = vec4(c.rgb + flat_.rgb * (1.0 - c.a), max(c.a, flat_.a)); }";
    private final FloatBuffer corners = floats(12), uv = floats(8);
    private final Map<TileGrid.Tile, Integer> textures = new IdentityHashMap<>();
    private final Map<TileGrid.Tile, int[]> uploaded = new IdentityHashMap<>();
    private int program;

    TileView() {
        uv.put(new float[] { 0, 0, 1, 0, 1, 1, 0, 1 }).position(0);
    }

    private static FloatBuffer floats(int n) {
        return ByteBuffer.allocateDirect(n * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
    }

    void create() {
        program = CameraBackground.program(VERTEX, FRAGMENT);
        textures.clear();
        uploaded.clear();
    }

    private void begin(float[] vp) {
        GLES20.glUseProgram(program);
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "vp"), 1, false, vp, 0);
        GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "pic"), 0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        // A wall may hide another one in a room that is not convex.
        GLES20.glEnable(GLES20.GL_DEPTH_TEST);
        GLES20.glDepthFunc(GLES20.GL_LEQUAL);
        int t = GLES20.glGetAttribLocation(program, "t");
        GLES20.glVertexAttribPointer(t, 2, GLES20.GL_FLOAT, false, 0, uv);
        GLES20.glEnableVertexAttribArray(t);
    }

    private void shape(TileGrid.Tile tile, CaptureMath m, int mode) {
        corners.position(0);
        for (double[] c : new double[][] { tile.at(0, 0), tile.at(1, 0), tile.at(1, 1), tile.at(0, 1) }) corners.put(m.toTracking(c, c[2]));
        corners.position(0);
        int p = GLES20.glGetAttribLocation(program, "p");
        GLES20.glVertexAttribPointer(p, 3, GLES20.GL_FLOAT, false, 0, corners);
        GLES20.glEnableVertexAttribArray(p);
        GLES20.glDrawArrays(mode, 0, 4);
    }

    private void color(float r, float g, float b, float a, boolean filled) {
        GLES20.glUniform4f(GLES20.glGetUniformLocation(program, "flat_"), r, g, b, a);
        GLES20.glUniform1f(GLES20.glGetUniformLocation(program, "filled"), filled ? 1 : 0);
    }

    /** What was filmed, before the camera picture is drawn on top. */
    void drawFilmed(TileGrid grid, CaptureMath m, float[] vp, double[] camera) {
        begin(vp);
        color(0.10f, 0.12f, 0.14f, 1, true);
        for (TileGrid.Tile tile : grid.tiles) {
            if (!tile.faces(camera)) continue;
            bind(tile);
            shape(tile, m, GLES20.GL_TRIANGLE_FAN);
        }
    }

    /** What is left to film, darkened over the camera picture; the tile looked at has a thick edge. */
    void drawLeft(TileGrid grid, CaptureMath m, float[] vp, double[] camera, TileGrid.Tile lookedAt) {
        begin(vp);
        boolean ceiling = !grid.enough(TileGrid.CEILING);
        GLES20.glEnable(GLES20.GL_BLEND);
        GLES20.glBlendFunc(GLES20.GL_SRC_ALPHA, GLES20.GL_ONE_MINUS_SRC_ALPHA);
        for (TileGrid.Tile tile : grid.tiles) {
            if (tile.done() || !tile.faces(camera) || tile.surface == TileGrid.CEILING && !ceiling) continue;
            color(0, 0, 0, 0.45f, false);
            shape(tile, m, GLES20.GL_TRIANGLE_FAN);
        }
        // Edges last and never hidden by the tile they border.
        GLES20.glDisable(GLES20.GL_DEPTH_TEST);
        for (TileGrid.Tile tile : grid.tiles) {
            if (tile.done() || !tile.faces(camera) || tile.surface == TileGrid.CEILING && !ceiling) continue;
            GLES20.glLineWidth(tile == lookedAt ? 7 : 2);
            color(1, 1, 1, tile == lookedAt ? 0.95f : 0.35f, false);
            shape(tile, m, GLES20.GL_LINE_LOOP);
        }
        GLES20.glDisable(GLES20.GL_BLEND);
    }

    private void bind(TileGrid.Tile tile) {
        Integer id = textures.get(tile);
        if (id == null) {
            int[] made = new int[1];
            GLES20.glGenTextures(1, made, 0);
            textures.put(tile, id = made[0]);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id);
            for (int side : new int[] { GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_TEXTURE_WRAP_T }) GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, side, GLES20.GL_CLAMP_TO_EDGE);
            for (int size : new int[] { GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_TEXTURE_MAG_FILTER }) GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, size, GLES20.GL_LINEAR);
            upload(new int[TileGrid.N * TileGrid.N]);
        }
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id);
        int[] picture = tile.picture;
        if (picture == null || picture == uploaded.get(tile)) return;
        upload(picture);
        uploaded.put(tile, picture);
    }

    private static void upload(int[] argb) {
        int[] abgr = new int[argb.length];
        for (int i = 0; i < abgr.length; i++) abgr[i] = argb[i] & 0xFF00FF00 | argb[i] >> 16 & 0xFF | (argb[i] & 0xFF) << 16;
        // Bytes in memory: red, green, blue, alpha.
        IntBuffer b = ByteBuffer.allocateDirect(abgr.length * 4).order(ByteOrder.LITTLE_ENDIAN).asIntBuffer();
        b.put(abgr).position(0);
        GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, TileGrid.N, TileGrid.N, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, b);
    }
}
