package app.skaitch.survey;

import android.opengl.GLES11Ext;
import android.opengl.GLES20;
import com.google.ar.core.Coordinates2d;
import com.google.ar.core.Frame;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;

/** Draws ARCore's camera texture behind everything. Used on the GL thread only. */
final class CameraBackground {
    private static final String VERTEX =
        "attribute vec2 p; attribute vec2 t; uniform float zoom; varying vec2 uv; void main() { gl_Position = vec4(p * zoom, 0.0, 1.0); uv = t; }";
    private static final String FRAGMENT =
        "#extension GL_OES_EGL_image_external : require\nprecision mediump float; varying vec2 uv; uniform samplerExternalOES cam;"
            + " void main() { gl_FragColor = texture2D(cam, uv); }";
    private final FloatBuffer quad = floats(new float[] { -1, -1, 1, -1, -1, 1, 1, 1 });
    private final FloatBuffer uv = floats(new float[8]);
    private boolean mapped;
    private int program;
    int texture;

    private static FloatBuffer floats(float[] v) {
        FloatBuffer b = ByteBuffer.allocateDirect(v.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        b.put(v).position(0);
        return b;
    }

    private static int shader(int type, String source) {
        int s = GLES20.glCreateShader(type);
        GLES20.glShaderSource(s, source);
        GLES20.glCompileShader(s);
        int[] ok = new int[1];
        GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) throw new IllegalStateException(GLES20.glGetShaderInfoLog(s));
        return s;
    }

    static int program(String vertex, String fragment) {
        int made = GLES20.glCreateProgram();
        GLES20.glAttachShader(made, shader(GLES20.GL_VERTEX_SHADER, vertex));
        GLES20.glAttachShader(made, shader(GLES20.GL_FRAGMENT_SHADER, fragment));
        GLES20.glLinkProgram(made);
        int[] ok = new int[1];
        GLES20.glGetProgramiv(made, GLES20.GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) throw new IllegalStateException(GLES20.glGetProgramInfoLog(made));
        return made;
    }

    void create() {
        int[] id = new int[1];
        GLES20.glGenTextures(1, id, 0);
        texture = id[0];
        int target = GLES11Ext.GL_TEXTURE_EXTERNAL_OES;
        GLES20.glBindTexture(target, texture);
        GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(target, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        program = program(VERTEX, FRAGMENT);
        mapped = false;
    }

    /** `visible`: share of the picture a full screen shows; the quad extends past the screen to hold it all. */
    void draw(Frame frame, float zoom, float[] visible) {
        if (frame.hasDisplayGeometryChanged() || !mapped) {
            float[] screen = { -1, -1, 1, -1, -1, 1, 1, 1 }, picture = new float[8], corners = new float[8], all = new float[8];
            frame.transformCoordinates2d(Coordinates2d.OPENGL_NORMALIZED_DEVICE_COORDINATES, screen, Coordinates2d.TEXTURE_NORMALIZED, picture);
            float right = 1 / visible[0], up = 1 / visible[1];
            for (int i = 0; i < 8; i++) {
                corners[i] = screen[i] * (i % 2 == 0 ? right : up);
                // The mapping is linear: carry it on from the screen's corners to the picture's.
                int k = i % 2, v = i - k;
                float across = (picture[2 + k] - picture[k]) / 2, along = (picture[4 + k] - picture[k]) / 2, middle = (picture[k] + picture[6 + k]) / 2;
                all[i] = middle + screen[v] * right * across + screen[v + 1] * up * along;
            }
            quad.position(0);
            quad.put(corners).position(0);
            uv.position(0);
            uv.put(all).position(0);
            mapped = true;
        }
        if (frame.getTimestamp() == 0) return; // no camera image yet
        GLES20.glDisable(GLES20.GL_DEPTH_TEST);
        GLES20.glUseProgram(program);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texture);
        GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "cam"), 0);
        GLES20.glUniform1f(GLES20.glGetUniformLocation(program, "zoom"), zoom);
        int p = GLES20.glGetAttribLocation(program, "p"), t = GLES20.glGetAttribLocation(program, "t");
        quad.position(0);
        uv.position(0);
        GLES20.glVertexAttribPointer(p, 2, GLES20.GL_FLOAT, false, 0, quad);
        GLES20.glVertexAttribPointer(t, 2, GLES20.GL_FLOAT, false, 0, uv);
        GLES20.glEnableVertexAttribArray(p);
        GLES20.glEnableVertexAttribArray(t);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
    }
}
