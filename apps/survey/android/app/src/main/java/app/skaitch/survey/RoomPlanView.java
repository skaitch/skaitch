package app.skaitch.survey;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;
import org.json.JSONArray;
import org.json.JSONObject;

/** Small plan of the room, as drawn in the survey: which corner to aim at, the openings, and where the phone is. */
final class RoomPlanView extends View {
    private final double[][] polygon;
    private final JSONArray openings;
    private final boolean[] openSides;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float dp = getResources().getDisplayMetrics().density;
    private double minX = Double.MAX_VALUE, minY = Double.MAX_VALUE, maxX = -Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
    private int target = -1;
    private double[] camera;
    private float[][] seen;

    RoomPlanView(Context context, double[][] polygon, JSONArray openings, boolean[] openSides) {
        super(context);
        this.polygon = polygon;
        this.openings = openings;
        this.openSides = openSides;
        for (double[] p : polygon) {
            minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
            minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
        }
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(13 * dp);
    }

    /** `seen`: once filming, share of each piece of each wall already filmed; null before. */
    void show(int target, double[] camera, float[][] seen) {
        this.seen = seen;
        this.target = target;
        this.camera = camera;
        invalidate();
    }

    private float[] at(double x, double y) {
        float margin = 24 * dp;
        double scale = Math.min((getWidth() - 2 * margin) / Math.max(0.1, maxX - minX), (getHeight() - 2 * margin) / Math.max(0.1, maxY - minY));
        return new float[] {
            (float) (getWidth() / 2.0 + (x - (minX + maxX) / 2) * scale), (float) (getHeight() / 2.0 - (y - (minY + maxY) / 2) * scale),
        };
    }

    @Override
    protected void onDraw(Canvas canvas) {
        canvas.drawColor(0xC0101418);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(3 * dp);
        for (int i = 0; i < polygon.length; i++) {
            double[] v = polygon[i], w = polygon[(i + 1) % polygon.length];
            float[] p = at(v[0], v[1]), q = at(w[0], w[1]);
            if (openSides[i]) { // Nothing is built there: a faint thin line closes the room.
                paint.setColor(0x60FFFFFF);
                paint.setStrokeWidth(dp);
                canvas.drawLine(p[0], p[1], q[0], q[1], paint);
                paint.setStrokeWidth(3 * dp);
                continue;
            }
            paint.setColor(RoomOverlay.wallColor(i));
            if (seen == null) { canvas.drawLine(p[0], p[1], q[0], q[1], paint); continue; }
            // Thin and faint where nothing was filmed, thick and bright once all of it was.
            int color = paint.getColor(), n = seen[i].length;
            for (int c = 0; c < n; c++) {
                float a = (float) c / n, b = (c + 1f) / n, s = seen[i][c];
                paint.setColor(color);
                paint.setAlpha(Math.round(70 + 185 * s));
                paint.setStrokeWidth((s >= 1 ? 7 : 2) * dp);
                canvas.drawLine(p[0] + a * (q[0] - p[0]), p[1] + a * (q[1] - p[1]), p[0] + b * (q[0] - p[0]), p[1] + b * (q[1] - p[1]), paint);
            }
        }
        paint.setStrokeWidth((seen == null ? 6 : 3) * dp);
        for (int i = 0; openings != null && i < openings.length(); i++) {
            JSONObject o = openings.optJSONObject(i);
            JSONArray a = o == null ? null : o.optJSONArray("from"), b = o == null ? null : o.optJSONArray("to");
            if (a == null || b == null) continue;
            paint.setColor("window".equals(o.optString("kind")) ? Color.WHITE : Color.rgb(200, 150, 100));
            float[] p = at(a.optDouble(0), a.optDouble(1)), q = at(b.optDouble(0), b.optDouble(1));
            canvas.drawLine(p[0], p[1], q[0], q[1], paint);
        }
        paint.setStyle(Paint.Style.FILL);
        for (int i = 0; i < polygon.length; i++) {
            float[] p = at(polygon[i][0], polygon[i][1]);
            boolean aimed = i == target;
            paint.setColor(aimed ? Color.rgb(64, 224, 128) : Color.WHITE);
            canvas.drawCircle(p[0], p[1], (aimed ? 8 : 3) * dp, paint);
            // Label pushed outwards from the middle of the plan.
            float dx = p[0] - getWidth() / 2f, dy = p[1] - getHeight() / 2f, d = Math.max(1, (float) Math.hypot(dx, dy));
            canvas.drawText("P" + (i + 1), p[0] + dx / d * 15 * dp, p[1] + dy / d * 15 * dp + 5 * dp, paint);
        }
        if (camera == null) return;
        float[] c = at(camera[0], camera[1]);
        paint.setColor(Color.rgb(255, 176, 32));
        canvas.drawCircle(Math.max(6 * dp, Math.min(getWidth() - 6 * dp, c[0])), Math.max(6 * dp, Math.min(getHeight() - 6 * dp, c[1])), 6 * dp, paint);
    }
}
