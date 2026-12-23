package app.skaitch.survey;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;
import java.util.ArrayList;
import java.util.List;

/** The reticle, the aimed corners and the surveyed walls with their marks, drawn over the camera. */
final class RoomOverlay extends View {
    /** One colour per wall, the same over the camera and on the small plan. */
    private static final int[] WALLS = { 0xFFFFB020, 0xFF4FC3F7, 0xFFFF7597, 0xFFB39DFF, 0xFF7EE081, 0xFFFFF176 };
    private static final float NEAR = 0.05f;

    static int wallColor(int wall) {
        return WALLS[wall % WALLS.length];
    }

    /** What to draw in one frame, in clip space. Built on the GL thread, then only read. */
    static final class Scene {
        private final List<float[]> lines = new ArrayList<>(), points = new ArrayList<>(), anchors = new ArrayList<>();
        private final List<float[]> lineStyles = new ArrayList<>();
        private final List<Integer> lineColors = new ArrayList<>(), labelColors = new ArrayList<>();
        private final List<String> labels = new ArrayList<>();
        boolean reticle, onFloor;

        void line(float[] segment, int color, float widthDp) {
            lines.add(segment);
            lineColors.add(color);
            lineStyles.add(new float[] { widthDp });
        }

        void label(float[] at, String text, int color) {
            points.add(at);
            labels.add(text);
            labelColors.add(color);
        }

        void aimed(float[] at) {
            anchors.add(at);
        }
    }

    private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG), text = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp;
    private Scene scene = new Scene();

    RoomOverlay(Context context) {
        super(context);
        dp = getResources().getDisplayMetrics().density;
        line.setStyle(Paint.Style.STROKE);
        text.setTextSize(16 * dp);
        text.setTextAlign(Paint.Align.CENTER);
        text.setFakeBoldText(true);
        text.setShadowLayer(4 * dp, 0, 0, Color.BLACK);
    }

    void show(Scene scene) {
        this.scene = scene;
        invalidate();
    }

    @Override
    protected void onDraw(Canvas canvas) {
        for (int i = 0; i < scene.lines.size(); i++) {
            float[] s = scene.lines.get(i);
            float w0 = s[3], w1 = s[7];
            if (w0 < NEAR && w1 < NEAR) continue;
            // Cut the part behind the camera.
            float a = w0 < NEAR ? (NEAR - w0) / (w1 - w0) : 0, b = w1 < NEAR ? (NEAR - w0) / (w1 - w0) : 1;
            line.setColor(scene.lineColors.get(i));
            line.setStrokeWidth(scene.lineStyles.get(i)[0] * dp);
            canvas.drawLine(x(s, a), y(s, a), x(s, b), y(s, b), line);
        }
        for (int i = 0; i < scene.points.size(); i++) {
            float[] p = scene.points.get(i);
            if (p[3] < NEAR) continue;
            text.setColor(scene.labelColors.get(i));
            canvas.drawText(scene.labels.get(i), x(p), y(p), text);
        }
        line.setColor(Color.rgb(64, 224, 128));
        line.setStrokeWidth(3 * dp);
        for (float[] p : scene.anchors) if (p[3] > NEAR) canvas.drawCircle(x(p), y(p), 9 * dp, line);
        if (!scene.reticle) return;
        line.setColor(scene.onFloor ? Color.rgb(64, 224, 128) : Color.WHITE);
        line.setStrokeWidth(2 * dp);
        float cx = getWidth() / 2f, cy = getHeight() / 2f, r = 16 * dp;
        canvas.drawCircle(cx, cy, r, line);
        canvas.drawLine(cx - r, cy, cx + r, cy, line);
        canvas.drawLine(cx, cy - r, cx, cy + r, line);
    }

    private float x(float[] p) {
        return (p[0] / p[3] + 1) / 2 * getWidth();
    }

    private float y(float[] p) {
        return (1 - p[1] / p[3]) / 2 * getHeight();
    }

    private float x(float[] s, float k) {
        return ((s[0] + k * (s[4] - s[0])) / (s[3] + k * (s[7] - s[3])) + 1) / 2 * getWidth();
    }

    private float y(float[] s, float k) {
        return (1 - (s[1] + k * (s[5] - s[1])) / (s[3] + k * (s[7] - s[3]))) / 2 * getHeight();
    }
}
