package app.skaitch.survey;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.Image;
import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.opengl.Matrix;
import android.os.Bundle;
import android.util.Size;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.google.ar.core.Anchor;
import com.google.ar.core.ArCoreApk;
import com.google.ar.core.Camera;
import com.google.ar.core.CameraConfig;
import com.google.ar.core.CameraConfigFilter;
import com.google.ar.core.CameraIntrinsics;
import com.google.ar.core.Config;
import com.google.ar.core.Frame;
import com.google.ar.core.ImageMetadata;
import com.google.ar.core.Plane;
import com.google.ar.core.PointCloud;
import com.google.ar.core.Pose;
import com.google.ar.core.Session;
import com.google.ar.core.TrackingState;
import com.google.ar.core.exceptions.MetadataNotFoundException;
import com.google.ar.core.exceptions.NotYetAvailableException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Films a room (ADR 0024, trial): aim at two corners (floor or ceiling), check the room's outline over the camera,
 * walk while the tiles fill, see what is missing, then optionally aim at the first corner again to measure drift.
 *
 * Everything about tracking runs on the GL thread; buttons only queue work onto it.
 */
public class CaptureActivity extends AppCompatActivity implements GLSurfaceView.Renderer {
    static final String ROOM = "room", TEXTS = "texts";

    private enum Step { AIM_FIRST, AIM_SECOND, CHECK, FILM, REVIEW, RETURN, SAVING }

    /** A new image is kept after this much movement or turning. */
    private static final float MOVE_M = 0.25f, TURN_RAD = (float) Math.toRadians(15);
    /** Motion blur accepted, and the laxer limit once no image was sharp enough for a while. */
    private static final float BLUR_PX = 3, BLUR_RELAXED_PX = 8;
    private static final long RELAX_AFTER_NS = 1_500_000_000L;
    private static final int MAX_IMAGES = 400;
    private static final float MAX_AIM_M = 8;

    private GLSurfaceView surface;
    private RoomOverlay overlay;
    private RoomPlanView plan;
    private TextView message;
    private Button primary, secondary, cancel, zoomButton;
    /** Enlarges the display only: tracking and saved images always use the whole picture. */
    private volatile float zoom = 1;
    /** Shows the whole picture, as saved: at 1 the screen cuts its sides off. ARCore has no wider lens to offer. */
    private volatile float minZoom = 1;
    private static final float MAX_ZOOM = 5;
    /** Most losses came near 50° or above; trials kept below 10° had none. */
    private static final double MAX_TILT_DEG = 30;
    /** While filming, the tiles already filmed are shown around the live picture. */
    private static final float FILM_ZOOM = 0.5f;
    private boolean installRequested;
    /** Images so far, and whether the review is shown: for the UI thread. */
    private volatile int taken;
    private boolean reviewing;

    private JSONObject room, texts;
    private double[][] polygon;
    private int[] corners;
    private double ceiling;
    private boolean shapeResolved, ceilingMeasured;
    private String[] labels;
    /** By edge of the polygon; openings as x1, y1, x2, y2, bottom, top. */
    private String[] wallNames, wallIds;
    private double[][] openings;
    /** By edge of the polygon: sides where nothing is built (ADR 0026). */
    private boolean[] openSides;
    private double planned;

    /** Only ever holds a session already resumed once: the GL thread may be drawing before that. */
    private volatile Session session;
    private CaptureStore store;
    private final CameraBackground background = new CameraBackground();
    private final TileView tileView = new TileView();
    /** Made when filming begins; painted by the store's worker. */
    private volatile TileGrid grid;

    // GL thread only.
    private Step step = Step.AIM_FIRST;
    private final Anchor[] anchors = new Anchor[2];
    private final float[][] aims = new float[2][];
    private float[] returnAimed, returnExpected;
    private float[] aimed;
    /** A line of sight, with the floor level known then. */
    private static final class Aim {
        final float[] eye, ray;
        final float level;
        final String at;
        final float[] point;

        Aim(float[] eye, float[] ray, float level, String at, float[] point) {
            this.eye = eye;
            this.ray = ray;
            this.level = level;
            this.at = at;
            this.point = point;
        }
    }
    /** The one on screen, and the one there when the button was touched: pressing it shakes the phone. */
    private volatile Aim aim, pressed;
    private Aim firstAim;
    private float[] firstPlaced;
    /** Distance aimed at before the height was corrected. */
    private double aimedDistance;
    /** Whether the plan's distance gave the height, and a detected floor agrees with the result. */
    private boolean levelled, confirmed;
    /** Where the corner is being aimed at: "floor" or "ceiling". */
    private String aimedAt = "floor", returnAt;
    private final String[] aimsAt = new String[2];
    private Pose lastPose, keptPose;
    private long lastTime, dueSince;
    private boolean wasTracking, tooFast, floorFound;
    /** At the check: corners taken one for the other, and something wrong enough to say so before filming. */
    private boolean exchanged, warning;
    private double[] cameraPlan;
    private float shownZoom = 1;
    private float[] visible;
    private int trackingLosses, viewWidth, viewHeight;
    /**
     * After tracking was lost, ARCore may start again from a wrong position until it recognises the room.
     * Seen from the room, the camera then jumps: ARCore moves either the camera or the corners. Images
     * taken since the loss moved with it, so the same jump puts them in their place.
     */
    private float[] cornerWhenLost;
    /** Taken since the loss. Kept once said to be aligned too, as a later jump would prove it wrong. */
    private final List<Shot> unplaced = new ArrayList<>();
    private boolean placedByHand;
    private final List<Shot> shots = new ArrayList<>();
    /** Camera seen from the room in the previous camera image, and how fast it moved then. */
    private Pose lastInRoom;
    private long lastInRoomTime;
    private double stepSpeed, turnSpeed;
    /** Latest tilt upwards, and how many details tracking followed: to explain a loss. */
    private double tilt;
    private int details;

    private static final class Shot {
        final String file;
        final int index, width, height;
        /** Where the image is known to have been taken, and the room as placed then. */
        Pose pose;
        CaptureMath room;
        final Pose inRoom;
        final float[] focal, principal;

        Shot(String file, int index, Pose pose, Pose inRoom, CaptureMath room, CameraIntrinsics optics, int width, int height) {
            this.file = file;
            this.index = index;
            this.pose = pose;
            this.inRoom = inRoom;
            this.room = room;
            this.focal = optics.getFocalLength();
            this.principal = optics.getPrincipalPoint();
            this.width = width;
            this.height = height;
        }
    }
    private final JSONArray images = new JSONArray();
    private String shownMessage = "";
    private Step shownStep;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            room = new JSONObject(getIntent().getStringExtra(ROOM));
            texts = new JSONObject(getIntent().getStringExtra(TEXTS));
            JSONArray p = room.getJSONArray("polygon"), c = room.getJSONArray("corners");
            polygon = new double[p.length()][];
            for (int i = 0; i < polygon.length; i++) polygon[i] = new double[] { p.getJSONArray(i).getDouble(0), p.getJSONArray(i).getDouble(1) };
            corners = new int[] { c.getInt(0), c.getInt(1) };
            ceiling = room.getDouble("ceilingHeight_m");
            shapeResolved = room.optBoolean("shapeResolved");
            ceilingMeasured = room.optBoolean("ceilingMeasured");
            labels = new String[] { "P" + (corners[0] + 1), "P" + (corners[1] + 1) };
            wallNames = new String[polygon.length];
            wallIds = new String[polygon.length];
            JSONArray w = room.getJSONArray("walls"), o = room.getJSONArray("openings");
            for (int i = 0; i < w.length(); i++) {
                wallNames[w.getJSONObject(i).getInt("from")] = w.getJSONObject(i).getString("label");
                wallIds[w.getJSONObject(i).getInt("from")] = w.getJSONObject(i).getString("id");
            }
            openSides = new boolean[polygon.length];
            JSONArray sides = room.optJSONArray("openSides");
            for (int i = 0; sides != null && i < sides.length(); i++) openSides[sides.getInt(i)] = true;
            for (int i = 0; i < wallNames.length; i++) if (wallNames[i] == null) wallNames[i] = "";
            openings = new double[o.length()][];
            for (int i = 0; i < openings.length; i++) {
                JSONObject e = o.getJSONObject(i);
                JSONArray f = e.getJSONArray("from"), t = e.getJSONArray("to");
                openings[i] = new double[] { f.getDouble(0), f.getDouble(1), t.getDouble(0), t.getDouble(1), e.getDouble("bottom_m"), e.getDouble("top_m") };
            }
            double[] a = polygon[corners[0]], b = polygon[corners[1]];
            planned = Math.hypot(b[0] - a[0], b[1] - a[1]);
        } catch (JSONException | RuntimeException e) {
            fail(e);
            return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        buildViews();
    }

    @SuppressLint("ClickableViewAccessibility") // pinching has a button equivalent; the primary button still gets its clicks
    private void buildViews() {
        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        FrameLayout root = new FrameLayout(this);
        surface = new GLSurfaceView(this);
        surface.setPreserveEGLContextOnPause(true);
        surface.setEGLContextClientVersion(2);
        surface.setRenderer(this);
        overlay = new RoomOverlay(this);
        root.addView(surface);
        root.addView(overlay);

        message = new TextView(this);
        message.setTextColor(Color.WHITE);
        message.setTextSize(17);
        message.setBackgroundColor(0xB0000000);
        message.setPadding(pad, pad, pad, pad);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(message, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));

        plan = new RoomPlanView(this, polygon, room.optJSONArray("openings"), openSides);
        int side = 9 * pad;
        FrameLayout.LayoutParams corner = new FrameLayout.LayoutParams(side, side, Gravity.BOTTOM | Gravity.END);
        root.addView(plan, corner);
        // Tapped, the plan grows to read it, then shrinks back.
        plan.setOnClickListener(v -> {
            corner.width = corner.height = corner.width == side ? Math.min(root.getWidth() - 2 * pad, 20 * pad) : side;
            plan.setLayoutParams(corner);
        });

        ScaleGestureDetector pinch = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(@NonNull ScaleGestureDetector d) {
                setZoom(zoom * d.getScaleFactor());
                return true;
            }
        });
        overlay.setOnTouchListener((v, event) -> pinch.onTouchEvent(event));
        zoomButton = button("", v -> setZoom(zoom < 0.99f ? 1 : zoom < 1.5f ? 2 : zoom < 3 ? 4 : minZoom));
        FrameLayout.LayoutParams left = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.START);
        root.addView(zoomButton, left);
        setZoom(1);

        LinearLayout bar = new LinearLayout(this);
        bar.setPadding(pad, pad, pad, pad);
        cancel = button(texts.optString("cancel"), v -> { if (reviewing) surface.queueEvent(this::measureDrift); else leave(); });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                leave();
            }
        });
        secondary = button("", v -> surface.queueEvent(this::onSecondary));
        primary = button("", v -> surface.queueEvent(this::onPrimary));
        primary.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) pressed = aim;
            return false;
        });
        for (Button b : new Button[] { cancel, secondary, primary }) bar.addView(b, new LinearLayout.LayoutParams(0, -2, 1));
        root.addView(bar, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        setContentView(root);

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            message.setPadding(pad, pad + i.top, pad, pad);
            bar.setPadding(pad, pad, pad, pad + i.bottom);
            corner.setMargins(pad, pad, pad, 6 * pad + i.bottom);
            plan.setLayoutParams(corner);
            left.setMargins(pad, pad, pad, 6 * pad + i.bottom);
            zoomButton.setLayoutParams(left);
            return insets;
        });
    }

    /** Leaving deletes the images: never without asking once there are some. */
    private void leave() {
        if (taken == 0) { setResult(RESULT_CANCELED); finish(); return; }
        new AlertDialog.Builder(this)
            .setMessage(texts.optString("leave").replace("{count}", String.valueOf(taken)))
            .setPositiveButton(texts.optString("save"), (d, w) -> surface.queueEvent(this::save))
            .setNeutralButton(texts.optString("continue"), null)
            .setNegativeButton(texts.optString("delete"), (d, w) -> { setResult(RESULT_CANCELED); finish(); })
            .show();
    }

    private void setZoom(float value) {
        zoom = Math.max(minZoom, Math.min(MAX_ZOOM, value));
        String shown = String.format(Locale.getDefault(), "%.1f×", zoom);
        zoomButton.setText(shown);
        zoomButton.setContentDescription(texts.optString("zoom") + " " + shown);
    }

    private Button button(String text, View.OnClickListener onClick) {
        Button b = new Button(this);
        b.setText(text);
        b.setAllCaps(false);
        b.setOnClickListener(onClick);
        return b;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (surface == null) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.CAMERA }, 1);
            return;
        }
        try {
            if (session == null) {
                if (ArCoreApk.getInstance().requestInstall(this, !installRequested) == ArCoreApk.InstallStatus.INSTALL_REQUESTED) {
                    installRequested = true;
                    return;
                }
                Session opened = openSession();
                try { opened.resume(); } catch (Exception e) { opened.close(); throw e; }
                session = opened;
            } else {
                session.resume();
            }
        } catch (Exception e) {
            fail(e);
            return;
        }
        surface.onResume();
    }

    private Session openSession() throws Exception {
        Session s = new Session(this);
        try {
            // The sharpest image stream the device gives beside the preview.
            CameraConfig best = null;
            for (CameraConfig c : s.getSupportedCameraConfigs(new CameraConfigFilter(s).setFacingDirection(CameraConfig.FacingDirection.BACK))) {
                if (best == null || area(c) > area(best)) best = c;
            }
            if (best != null) s.setCameraConfig(best);
            s.configure(new Config(s)
                .setPlaneFindingMode(Config.PlaneFindingMode.HORIZONTAL)
                .setLightEstimationMode(Config.LightEstimationMode.DISABLED)
                .setFocusMode(Config.FocusMode.AUTO)
                .setUpdateMode(Config.UpdateMode.LATEST_CAMERA_IMAGE));
            return s;
        } catch (RuntimeException e) {
            s.close();
            throw e;
        }
    }

    private static int area(CameraConfig c) {
        return c.getImageSize().getWidth() * c.getImageSize().getHeight();
    }

    @Override
    public void onRequestPermissionsResult(int code, @NonNull String[] permissions, @NonNull int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (results.length > 0 && results[0] != PackageManager.PERMISSION_GRANTED) fail(new SecurityException(texts.optString("noCamera")));
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (surface == null || session == null) return;
        // The GL thread first: it must not update a paused session.
        surface.onPause();
        session.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (session != null) session.close();
        session = null;
        // Left without saving: nothing stays on the device.
        if (store != null) store.discard();
        store = null;
    }

    private void fail(Throwable e) {
        String text = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
        setResult(RESULT_CANCELED, new Intent().putExtra("error", text));
        finish();
    }

    // --- GL thread ---

    @Override
    public void onSurfaceCreated(GL10 gl, EGLConfig config) {
        background.create();
        tileView.create();
    }

    @Override
    public void onSurfaceChanged(GL10 gl, int width, int height) {
        viewWidth = width;
        viewHeight = height;
        GLES20.glViewport(0, 0, width, height);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onDrawFrame(GL10 gl) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT | GLES20.GL_DEPTH_BUFFER_BIT);
        Session s = session;
        if (s == null || step == Step.SAVING) return;
        try {
            s.setCameraTextureName(background.texture);
            s.setDisplayGeometry(getWindowManager().getDefaultDisplay().getRotation(), viewWidth, viewHeight);
            Frame frame = s.update();
            Size picture = s.getCameraConfig().getTextureSize();
            visible = CaptureMath.visibleShare(viewWidth, viewHeight, Math.max(picture.getWidth(), picture.getHeight()), Math.min(picture.getWidth(), picture.getHeight()));
            minZoom = step == Step.FILM || step == Step.REVIEW ? FILM_ZOOM : Math.min(visible[0], visible[1]);
            shownZoom = Math.max(zoom, minZoom);
            onFrame(s, frame);
        } catch (Exception e) {
            step = Step.SAVING;
            runOnUiThread(() -> fail(e));
        }
    }

    private void onFrame(Session s, Frame frame) throws JSONException {
        Camera camera = frame.getCamera();
        boolean tracking = camera.getTrackingState() == TrackingState.TRACKING;
        if (!tracking) {
            if (wasTracking && step == Step.FILM) {
                trackingLosses++;
                Log.i("RoomCapture", String.format(Locale.ROOT, "position lost: tilt %.0f deg, %d details followed, %s", tilt, details, camera.getTrackingFailureReason()));
            }
            if (wasTracking && anchors[0] != null) {
                cornerWhenLost = anchors[0].getPose().getTranslation();
                // Taken since an earlier loss never made up for: nothing will place them any more.
                unplaced.clear();
                placedByHand = false;
            }
            wasTracking = false;
            lastPose = null;
            lastInRoom = null;
            aimed = null;
            aim = null;
            background.draw(frame, shownZoom, visible);
            show(text(step == Step.AIM_FIRST ? "searching" : "lost"), new RoomOverlay.Scene());
            return;
        }
        wasTracking = true;
        Pose jump = jump(camera.getPose(), frame.getTimestamp());
        if (jump != null && (cornerWhenLost != null || placedByHand)) found(jump);
        else if (cornerWhenLost != null && moved(cornerWhenLost, anchors[0].getPose().getTranslation())) found(null);
        boolean searching = cornerWhenLost != null;

        float[] view = new float[16], projection = new float[16], vp = new float[16];
        camera.getViewMatrix(view, 0);
        camera.getProjectionMatrix(projection, 0, 0.05f, 50f);
        Matrix.multiplyMM(vp, 0, projection, 0, view, 0);
        // Same enlargement as the camera picture, about the centre of the screen.
        for (int i = 0; i < 16; i += 4) { vp[i] *= shownZoom; vp[i + 1] *= shownZoom; }
        CaptureMath placed = anchors[1] == null ? null : alignment();
        boolean tiled = grid != null && placed != null && !searching && (step == Step.FILM || step == Step.REVIEW);
        TileGrid.Tile looked = null;
        double[] eyePlan = null;
        if (tiled) {
            eyePlan = placed.toPlan3(camera.getPose().getTranslation());
            looked = grid.lookedAt(eyePlan, placed.directionToPlan(camera.getPose().rotateVector(new float[] { 0, 0, -1 })));
            tileView.drawFilmed(grid, placed, vp, eyePlan);
        }
        background.draw(frame, shownZoom, visible);
        if (tiled) tileView.drawLeft(grid, placed, vp, eyePlan, looked);

        String note;
        aimed = null;
        Aim now = null;
        exchanged = warning = false;
        cameraPlan = placed == null ? null : placed.toPlan(camera.getPose().getTranslation());
        if (step == Step.AIM_FIRST || step == Step.AIM_SECOND || step == Step.RETURN) {
            Plane floor = floor(s, camera.getPose().ty());
            // Back at the first corner, keep the floor level it was aimed with: ARCore revising it is not drift.
            boolean back = step == Step.RETURN;
            if ((floor != null || back) && !searching) {
                float level = back ? anchors[0].getPose().ty() : floor.getCenterPose().ty();
                Pose eye = camera.getDisplayOrientedPose();
                // Ray through the centre of the screen, which the projection may offset slightly.
                float[] ray = eye.rotateVector(new float[] { projection[8] / projection[0], projection[9] / projection[5], -1 });
                aimed = CaptureMath.aimCorner(eye.getTranslation(), ray, level, ceiling, MAX_AIM_M);
                aimedAt = ray[1] < 0 ? "floor" : "ceiling";
                if (aimed != null) now = new Aim(eye.getTranslation(), ray, level, aimedAt, aimed);
            }
            note = searching ? text("relocate") : floor == null && !back ? text("searching")
                : text(step == Step.AIM_FIRST ? "aimFirst" : step == Step.AIM_SECOND ? "aimSecond" : "ceiling".equals(aimsAt[0]) ? "aimReturnCeiling" : "aimReturnFloor");
            floorFound = floor != null || back;
            // An assumed height is allowed but said: it shifts the corner if it is wrong.
            if (aimed != null) note += "\n" + text("ceiling".equals(aimedAt) && !ceilingMeasured ? "ceilingAssumed" : aimedAt)
                .replace("{height}", String.format(Locale.getDefault(), "%.2f", ceiling));
            if (step == Step.AIM_SECOND && aimed != null && !shapeResolved) note += "\n" + distances(CaptureMath.horizontalDistance(anchors[0].getPose().getTranslation(), aimed));
        } else if (step == Step.CHECK) {
            double length = CaptureMath.horizontalDistance(aims[0], aims[1]);
            exchanged = CaptureMath.exchanged(polygon, corners, anchors[0].getPose().getTranslation(), anchors[1].getPose().getTranslation(), camera.getPose().getTranslation());
            boolean far = shapeResolved && !levelled && CaptureMath.farFromPlan(length, planned), unsure = levelled && !confirmed;
            boolean outside = !exchanged && !CaptureMath.inside(cameraPlan, polygon);
            warning = exchanged || far || outside || unsure;
            note = text(exchanged ? "exchanged" : far ? "far" : outside ? "outside" : unsure ? "unsure" : "check");
            // Once the plan gave the height, both distances are the same by construction.
            if (!levelled) note += "\n" + distances(aimedDistance);
        } else if (step == Step.REVIEW) {
            note = (searching && !unplaced.isEmpty() ? text("relocate") + "\n" : "") + (missing().isEmpty() ? text("covered") : text("missing").replace("{list}", missing()));
        } else {
            boolean fast = film(frame, camera, placed, searching);
            TileGrid.View seen = looked == null || looked.done() || looked.surface == TileGrid.CEILING ? TileGrid.View.GOOD : grid.view(eyePlan, looked);
            // Before the position is lost, not after: nothing but ceiling in view gives tracking no detail.
            tilt = Math.toDegrees(Math.asin(Math.max(-1, Math.min(1, camera.getPose().rotateVector(new float[] { 0, 0, -1 })[1]))));
            boolean raised = tilt > MAX_TILT_DEG;
            warning = raised && !searching;
            try (PointCloud points = frame.acquirePointCloud()) { details = points.getPoints().remaining() / 4; }
            note = text(searching ? "relocateFilming" : raised ? "raised" : fast ? "tooFast" : seen == TileGrid.View.TOO_FAR ? "tileFar" : seen == TileGrid.View.TOO_SLANTED ? "tileSlanted" : "filming")
                + "\n" + coverage();
        }

        aim = now;
        RoomOverlay.Scene scene = new RoomOverlay.Scene();
        for (Anchor a : anchors) if (a != null) scene.aimed(clip(vp, a.getPose().getTranslation()));
        if (placed != null) drawRoom(scene, vp, placed, !tiled);
        show(note, scene);
    }

    /** Every wall in its colour: outline, one mark per metre (the tiles replace them), name, corners, doors and windows. */
    private void drawRoom(RoomOverlay.Scene scene, float[] vp, CaptureMath m, boolean marks) {
        for (int i = 0; i < polygon.length; i++) {
            double[] p = polygon[i], q = polygon[(i + 1) % polygon.length];
            double length = Math.hypot(q[0] - p[0], q[1] - p[1]);
            int color = RoomOverlay.wallColor(i), faint = (color & 0x00FFFFFF) | 0x70000000;
            scene.line(segment(vp, m.toTracking(p, 0), m.toTracking(q, 0)), color, 3);
            scene.line(segment(vp, m.toTracking(p, ceiling), m.toTracking(q, ceiling)), color, 3);
            scene.line(segment(vp, m.toTracking(p, 0), m.toTracking(p, ceiling)), color, 3);
            boolean built = !openSides[i];
            for (double d = 1; marks && built && d < length - 0.05; d++) {
                double[] at = { p[0] + (q[0] - p[0]) * d / length, p[1] + (q[1] - p[1]) * d / length };
                scene.line(segment(vp, m.toTracking(at, 0), m.toTracking(at, ceiling)), faint, 1);
            }
            for (double h = 1; marks && built && h < ceiling - 0.05; h++) scene.line(segment(vp, m.toTracking(p, h), m.toTracking(q, h)), faint, 1);
            double[] middle = { (p[0] + q[0]) / 2, (p[1] + q[1]) / 2 };
            scene.label(clip(vp, m.toTracking(middle, 1.6)), wallNames[i], color);
            // At both ends of the edge: furniture often hides the lower one.
            scene.label(clip(vp, m.toTracking(p, 0)), "P" + (i + 1), Color.WHITE);
            scene.label(clip(vp, m.toTracking(p, ceiling)), "P" + (i + 1), Color.WHITE);
        }
        for (double[] o : openings) {
            double[] a = { o[0], o[1] }, b = { o[2], o[3] };
            float[] a0 = m.toTracking(a, o[4]), b0 = m.toTracking(b, o[4]), a1 = m.toTracking(a, o[5]), b1 = m.toTracking(b, o[5]);
            for (float[][] e : new float[][][] { { a0, b0 }, { b0, b1 }, { b1, a1 }, { a1, a0 } }) scene.line(segment(vp, e[0], e[1]), Color.WHITE, 2);
        }
    }

    private static boolean moved(float[] a, float[] b) {
        return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 5e-4f;
    }

    /** The room in tracking space: between the two corners, turned like them. */
    private Pose roomPose() {
        float[] a = anchors[0].getPose().getTranslation(), b = anchors[1].getPose().getTranslation();
        double half = Math.atan2(-(b[2] - a[2]), b[0] - a[0]) / 2;
        return new Pose(new float[] { (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 }, new float[] { 0, (float) Math.sin(half), 0, (float) Math.cos(half) });
    }

    /** The correction of a camera that suddenly moves much more than it just did, seen from the room; else null. */
    private Pose jump(Pose camera, long time) {
        if (anchors[1] == null) { lastInRoom = null; return null; }
        if (lastInRoom != null && time <= lastInRoomTime) return null;
        Pose now = roomPose().inverse().compose(camera), before = lastInRoom;
        double step = before == null ? 0 : distance(before, now), turn = before == null ? 0 : turn(before, now);
        double seconds = (time - lastInRoomTime) / 1e9;
        // More than the speed it had explains, whether or not camera images were skipped.
        boolean jumped = before != null && seconds < 0.2 && (step > stepSpeed * seconds + 0.06 || turn > turnSpeed * seconds + Math.toRadians(5));
        lastInRoom = now;
        lastInRoomTime = time;
        if (!jumped) {
            stepSpeed = before == null ? 0 : step / seconds;
            turnSpeed = before == null ? 0 : turn / seconds;
            return null;
        }
        // Both are level: only a turn about the vertical and a move.
        float[] q = now.compose(before.inverse()).getRotationQuaternion();
        float n = (float) Math.hypot(q[1], q[3]);
        Pose level = Pose.makeRotation(0, q[1] / n, 0, q[3] / n);
        float[] from = level.rotateVector(before.getTranslation()), to = now.getTranslation();
        return Pose.makeTranslation(to[0] - from[0], to[1] - from[1], to[2] - from[2]).compose(level);
    }

    /** The room was recognised, with the camera's jump if there was one: the images waiting get their place. */
    private void found(Pose jump) throws JSONException {
        boolean redo = placedByHand && !unplaced.isEmpty();
        cornerWhenLost = null;
        placedByHand = false;
        if (jump != null || !unplaced.isEmpty()) Log.i("RoomCapture", "position found again, images placed: " + unplaced.size()
            + (jump == null ? "" : String.format(Locale.ROOT, ", jump %.2f m %.0f deg", Math.sqrt(jump.tx() * jump.tx() + jump.ty() * jump.ty() + jump.tz() * jump.tz()), Math.toDegrees(2 * Math.acos(Math.min(1, Math.abs(jump.qw())))))));
        place(jump, !redo);
        unplaced.clear();
        if (!redo) return;
        // Tiles were painted from wrong places: paint them all again.
        grid = new TileGrid(polygon, ceiling, openSides);
        for (Shot shot : shots) if (!images.getJSONObject(shot.index).has("placed")) repaint(shot);
    }

    private void place(Pose jump, boolean paint) throws JSONException {
        if (unplaced.isEmpty() || anchors[1] == null) return;
        Pose room = roomPose();
        CaptureMath placed = alignment();
        for (Shot shot : unplaced) {
            // From where the room was believed to be when it was taken to where it is now.
            if (jump != null) shot.pose = room.compose(jump).compose(shot.inRoom);
            shot.room = placed;
            images.getJSONObject(shot.index).put("position", array(shot.pose.getTranslation())).put("rotation", array(shot.pose.getRotationQuaternion()))
                .put("anchors", corners()).remove("placed");
            if (paint) repaint(shot);
        }
    }

    private void repaint(Shot shot) {
        final Pose pose = shot.pose;
        final CaptureMath room = shot.room;
        store.paint(shot.file, picture -> paint(shot, pose, room, picture));
    }

    private JSONArray corners() throws JSONException {
        return new JSONArray().put(array(anchors[0].getPose().getTranslation())).put(array(anchors[1].getPose().getTranslation()));
    }

    /** On the store's worker. */
    private void paint(Shot shot, Pose pose, CaptureMath placed, TileGrid.Picture picture) {
        float[] toCamera = new float[16];
        pose.inverse().toMatrix(toCamera, 0);
        grid.paint(shot.file, toCamera, shot.focal, shot.principal, shot.width, shot.height, placed.toPlan3(pose.getTranslation()), placed, picture);
    }

    /** Tiles filmed on the walls, the floor and the ceiling. */
    private String coverage() {
        int[] walls = new int[2];
        for (int i = 0; i < polygon.length; i++) { int[] w = grid.progress(i); walls[0] += w[0]; walls[1] += w[1]; }
        return text("coverage").replace("{walls}", share(walls)).replace("{floor}", share(grid.progress(TileGrid.FLOOR)))
            .replace("{ceiling}", grid.enough(TileGrid.CEILING) ? "✓" : share(grid.progress(TileGrid.CEILING)));
    }

    private static String share(int[] progress) {
        return progress[0] + "/" + progress[1];
    }

    /** Tiles not seen, by surface; empty when there are none. */
    private String missing() {
        StringBuilder list = new StringBuilder();
        for (int i = 0; i < polygon.length + 2; i++) {
            int surface = i < polygon.length ? i : i == polygon.length ? TileGrid.FLOOR : TileGrid.CEILING;
            int[] p = grid.progress(surface);
            if (grid.enough(surface)) continue;
            list.append(list.length() == 0 ? "" : ", ").append(surface >= 0 ? wallNames[surface] : text(surface == TileGrid.FLOOR ? "theFloor" : "theCeiling"))
                .append(" (").append(p[1] - p[0]).append(")");
        }
        return list.toString();
    }

    private JSONArray tiles() throws JSONException {
        JSONArray all = new JSONArray();
        for (TileGrid.Tile t : grid.tiles) {
            JSONObject on = t.surface >= 0 ? new JSONObject().put("kind", "wall").put("wallId", wallIds[t.surface])
                : new JSONObject().put("kind", t.surface == TileGrid.FLOOR ? "floor" : "ceiling");
            all.put(new JSONObject().put("surface", on).put("origin", new JSONArray(t.origin)).put("u", new JSONArray(t.u)).put("v", new JSONArray(t.v))
                .put("seen", (double) t.seen).put("images", new JSONArray(t.images)));
        }
        return all;
    }

    private CaptureMath alignment() {
        return new CaptureMath(polygon[corners[0]], polygon[corners[1]], anchors[0].getPose().getTranslation(), anchors[1].getPose().getTranslation());
    }

    private static Plane floor(Session s, float cameraY) {
        List<Plane> planes = planes(s);
        int i = CaptureMath.floor(levels(planes), areas(planes), cameraY);
        return i < 0 ? null : planes.get(i);
    }

    private static List<Plane> planes(Session s) {
        List<Plane> planes = new ArrayList<>();
        for (Plane p : s.getAllTrackables(Plane.class))
            if (p.getTrackingState() == TrackingState.TRACKING && p.getSubsumedBy() == null && p.getType() == Plane.Type.HORIZONTAL_UPWARD_FACING) planes.add(p);
        return planes;
    }

    private static double[] levels(List<Plane> planes) {
        double[] levels = new double[planes.size()];
        for (int i = 0; i < levels.length; i++) levels[i] = planes.get(i).getCenterPose().ty();
        return levels;
    }

    private static double[] areas(List<Plane> planes) {
        double[] areas = new double[planes.size()];
        for (int i = 0; i < areas.length; i++) areas[i] = planes.get(i).getExtentX() * planes.get(i).getExtentZ();
        return areas;
    }

    /** Keeps the image when the camera moved enough and this one is sharp. Returns whether it moves too fast. */
    private boolean film(Frame frame, Camera camera, CaptureMath placed, boolean searching) throws JSONException {
        Pose pose = camera.getPose();
        long time = frame.getTimestamp();
        Pose previous = lastPose;
        long elapsed = time - lastTime;
        // The screen may be drawn several times per camera image.
        if (elapsed <= 0) return tooFast;
        tooFast = false;
        lastPose = pose;
        lastTime = time;
        if (previous == null) return false;
        if (images.length() >= MAX_IMAGES || store.busy()) return false;
        boolean due = keptPose == null || distance(keptPose, pose) >= MOVE_M || turn(keptPose, pose) >= TURN_RAD;
        if (!due) { dueSince = 0; return false; }
        if (dueSince == 0) dueSince = time;

        CameraIntrinsics optics = camera.getImageIntrinsics();
        double seconds = elapsed / 1e9;
        double blur = exposure(frame) * optics.getFocalLength()[0] * (turn(previous, pose) + distance(previous, pose) / 1.5) / seconds;
        boolean relaxed = time - dueSince > RELAX_AFTER_NS;
        if (blur > (relaxed ? BLUR_RELAXED_PX : BLUR_PX)) return tooFast = relaxed;

        String file = String.format(Locale.ROOT, "images/%04d.jpg", images.length() + 1);
        try (Image image = frame.acquireCameraImage()) {
            Shot shot = new Shot(file, images.length(), pose, roomPose().inverse().compose(pose), placed, optics, image.getWidth(), image.getHeight());
            store.save(image, file, searching ? null : picture -> paint(shot, pose, placed, picture));
            shots.add(shot);
            if (searching || placedByHand) unplaced.add(shot);
            images.put(new JSONObject()
                .put("file", file)
                .put("t", time)
                .put("position", array(pose.getTranslation()))
                .put("rotation", array(pose.getRotationQuaternion()))
                .put("focal", array(optics.getFocalLength()))
                .put("principal", array(optics.getPrincipalPoint()))
                .put("size", new JSONArray().put(image.getWidth()).put(image.getHeight()))
                .put("blurPx", blur)
                .put("anchors", corners()));
            if (searching) images.getJSONObject(shot.index).put("placed", false);
            taken = images.length();
        } catch (NotYetAvailableException e) {
            return false;
        }
        keptPose = pose;
        dueSince = 0;
        return false;
    }

    private static double exposure(Frame frame) {
        try {
            return frame.getImageMetadata().getLong(ImageMetadata.SENSOR_EXPOSURE_TIME) / 1e9;
        } catch (NotYetAvailableException | MetadataNotFoundException e) {
            return 0.02; // a common indoor exposure
        }
    }

    private static float distance(Pose a, Pose b) {
        return (float) Math.sqrt(Math.pow(a.tx() - b.tx(), 2) + Math.pow(a.ty() - b.ty(), 2) + Math.pow(a.tz() - b.tz(), 2));
    }

    private static double turn(Pose a, Pose b) {
        return 2 * Math.acos(Math.min(1, Math.abs(a.inverse().compose(b).qw())));
    }

    private void onPrimary() {
        if (step == Step.AIM_FIRST || step == Step.AIM_SECOND) {
            Aim target = takenAim();
            if (target == null) return;
            if (step == Step.AIM_FIRST) {
                firstAim = target;
                firstPlaced = target.point;
                aims[0] = target.point;
                aimsAt[0] = target.at;
                anchors[0] = session.createAnchor(Pose.makeTranslation(target.point));
                step = Step.AIM_SECOND;
            } else if (CaptureMath.horizontalDistance(anchors[0].getPose().getTranslation(), target.point) < 0.3) {
                say("tooClose");
            } else {
                aimsAt[1] = target.at;
                place(target);
                step = Step.CHECK;
            }
        } else if (step == Step.CHECK && exchanged) {
            exchange();
        } else if (step == Step.CHECK) {
            cornerWhenLost = null; // the lines were just checked
            placedByHand = false;
            try {
                store = new CaptureStore(this, "cap_" + System.currentTimeMillis());
                SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
                utc.setTimeZone(TimeZone.getTimeZone("UTC"));
                room.put("startedAt", utc.format(new Date()));
                grid = new TileGrid(polygon, ceiling, openSides);
                step = Step.FILM;
                // The whole picture in view, with the tiles already filmed around it.
                minZoom = FILM_ZOOM;
                runOnUiThread(() -> setZoom(FILM_ZOOM));
            } catch (Exception e) {
                runOnUiThread(() -> fail(e));
            }
        } else if (step == Step.FILM) {
            if (images.length() > 0) step = Step.REVIEW;
            else say("noImage");
        } else if (step == Step.REVIEW) {
            save();
        } else if (step == Step.RETURN) {
            Aim target = takenAim();
            if (target == null) return;
            returnAimed = target.point;
            returnAt = target.at;
            returnExpected = anchors[0].getPose().getTranslation();
            save();
        }
    }

    private void measureDrift() {
        if (step != Step.REVIEW) return;
        step = Step.RETURN;
        runOnUiThread(() -> setZoom(1));
    }

    /** What the button was pressed on; a tap that cannot be taken says why, instead of seeming broken. */
    private Aim takenAim() {
        Aim chosen = pressed != null ? pressed : aim;
        pressed = null;
        if (wasTracking && chosen != null) return chosen;
        say(!wasTracking ? "lost" : cornerWhenLost != null ? "relocate" : !floorFound ? "searching" : "cannotAim");
        return null;
    }

    /**
     * Places both corners once the second one is aimed at. The plan's distance gives the height, and the
     * detected floor only confirms it; it decides alone when the cotes do not determine the shape.
     */
    private void place(Aim second) {
        // Tracking may have moved the first point since.
        float[] moved = anchors[0].getPose().getTranslation(), eye = firstAim.eye.clone();
        for (int k = 0; k < 3; k++) eye[k] += moved[k] - firstPlaced[k];
        float level = second.level;
        double up1 = "ceiling".equals(firstAim.at) ? ceiling : 0, up2 = "ceiling".equals(second.at) ? ceiling : 0;
        float[] a = CaptureMath.aimCorner(eye, firstAim.ray, level, ceiling, 2 * MAX_AIM_M), b = second.point;
        if (a == null) a = moved;
        aimedDistance = CaptureMath.horizontalDistance(a, b);
        double shift = shapeResolved ? CaptureMath.levelShift(eye, firstAim.ray, level + up1, second.eye, second.ray, level + up2, planned) : Double.NaN;
        levelled = false;
        if (!Double.isNaN(shift)) {
            float found = (float) (level + shift);
            float[] a1 = CaptureMath.aimCorner(eye, firstAim.ray, found, ceiling, 2 * MAX_AIM_M), b1 = CaptureMath.aimCorner(second.eye, second.ray, found, ceiling, 2 * MAX_AIM_M);
            if (a1 != null && b1 != null) { a = a1; b = b1; level = found; levelled = true; }
        }
        List<Plane> planes = planes(session);
        double[] levels = levels(planes), areas = areas(planes);
        confirmed = CaptureMath.confirmed(level, levels, areas);
        anchors[0].detach();
        anchors[0] = session.createAnchor(Pose.makeTranslation(a));
        anchors[1] = session.createAnchor(Pose.makeTranslation(b));
        aims[0] = a;
        aims[1] = b;
        try {
            room.put("aimedDistance_m", aimedDistance);
            if (levelled) room.put("levelShift_m", shift).put("floorConfirmed", confirmed);
            else { room.remove("levelShift_m"); room.remove("floorConfirmed"); }
        } catch (JSONException e) {
            runOnUiThread(() -> fail(e));
        }
        // Lengths only, to understand a failed trial.
        StringBuilder found = new StringBuilder();
        for (int i = 0; i < levels.length; i++) found.append(String.format(Locale.ROOT, " %.2f(%.1fm2)", second.eye[1] - levels[i], areas[i]));
        Log.i("RoomCapture", String.format(Locale.ROOT, "aimed %.3f planned %.3f shift %.3f confirmed %b at %s/%s phone above floor %.2f then %.2f, planes below it:%s",
            aimedDistance, planned, shift, confirmed, firstAim.at, second.at, eye[1] - level, second.eye[1] - level, found));
    }

    private void say(String key) {
        String reason = text(key);
        runOnUiThread(() -> Toast.makeText(this, reason, Toast.LENGTH_LONG).show());
    }

    /** The points aimed at stay; each now stands for the other corner. */
    private void exchange() {
        corners = new int[] { corners[1], corners[0] };
        labels = new String[] { labels[1], labels[0] };
        exchanged = false;
        try {
            JSONArray walls = room.getJSONArray("cornerWalls");
            room.put("corners", new JSONArray().put(corners[0]).put(corners[1]))
                .put("cornerWalls", new JSONArray().put(walls.get(1)).put(walls.get(0)));
        } catch (JSONException e) {
            runOnUiThread(() -> fail(e));
        }
    }

    private void onSecondary() {
        if (step == Step.CHECK || step == Step.AIM_SECOND) {
            for (int i = 0; i < 2; i++) if (anchors[i] != null) { anchors[i].detach(); anchors[i] = null; aims[i] = null; }
            cornerWhenLost = null;
            step = Step.AIM_FIRST;
        } else if (step == Step.FILM && cornerWhenLost != null) {
            try {
                place(null, true);
                cornerWhenLost = null;
                placedByHand = true;
            } catch (JSONException e) { runOnUiThread(() -> fail(e)); }
        } else if (step == Step.REVIEW) {
            // Movement since the last frame filmed would be measured over the whole pause.
            lastPose = null;
            dueSince = 0;
            step = Step.FILM;
        } else if (step == Step.RETURN) {
            save();
        }
    }

    private void save() {
        if (step == Step.SAVING) return;
        step = Step.SAVING;
        final CaptureStore done = store;
        final int count = images.length();
        try {
            room.put("version", 1)
                .put("aims", new JSONArray().put(array(aims[0])).put(array(aims[1])))
                .put("aimsAt", new JSONArray().put(aimsAt[0]).put(aimsAt[1]))
                .put("trackingLosses", trackingLosses)
                .put("images", images);
            if (returnAimed != null) room.put("returnAim", new JSONObject().put("aimed", array(returnAimed)).put("expected", array(returnExpected)).put("at", returnAt));
            done.complete();
            room.put("tiles", tiles());
            done.describe(room);
            runOnUiThread(() -> {
                store = null; // saved: no longer discarded on leaving
                setResult(RESULT_OK, new Intent().putExtra("id", done.id).putExtra("images", count));
                finish();
            });
        } catch (Exception e) {
            runOnUiThread(() -> fail(e));
        }
    }

    // --- Display ---

    private String text(String key) {
        return texts.optString(key).replace("{first}", labels[0]).replace("{second}", labels[1]);
    }

    private String distances(double measured) {
        return text("distance").replace("{aimed}", String.format(Locale.getDefault(), "%.2f", measured))
            .replace("{planned}", String.format(Locale.getDefault(), "%.2f", planned));
    }

    private void show(String note, RoomOverlay.Scene scene) {
        final Step now = step;
        final boolean lines = now == Step.FILM && wasTracking && cornerWhenLost != null;
        final boolean warn = warning || lines, swap = exchanged;
        final int target = now == Step.AIM_FIRST || now == Step.RETURN ? corners[0] : now == Step.AIM_SECOND ? corners[1] : -1;
        final double[] here = wasTracking ? cameraPlan : null;
        final boolean onFloor = aimed != null, newText = !note.equals(shownMessage) || now != shownStep;
        scene.reticle = now == Step.AIM_FIRST || now == Step.AIM_SECOND || now == Step.RETURN;
        scene.onFloor = onFloor;
        shownMessage = note;
        shownStep = now;
        final float[][] filmed = grid == null ? null : grid.columnsSeen();
        runOnUiThread(() -> {
            overlay.show(scene);
            plan.show(target, here, filmed);
            if (!newText) return;
            message.setText(note);
            message.setBackgroundColor(warn ? 0xE09A4B00 : 0xB0000000);
            reviewing = now == Step.REVIEW;
            cancel.setText(text(reviewing ? "drift" : "cancel"));
            primary.setText(text(now == Step.CHECK ? (swap ? "exchange" : warn ? "filmAnyway" : "film") : now == Step.FILM ? "finish" : now == Step.REVIEW ? "save" : "aim"));
            secondary.setText(text(lines ? "linesRight" : now == Step.RETURN ? "save" : now == Step.REVIEW ? "continue" : "restart"));
            secondary.setVisibility(now == Step.AIM_FIRST || now == Step.FILM && !lines ? View.INVISIBLE : View.VISIBLE);
        });
    }

    private static float[] clip(float[] vp, float[] p) {
        float[] out = new float[4];
        Matrix.multiplyMV(out, 0, vp, 0, new float[] { p[0], p[1], p[2], 1 }, 0);
        return out;
    }

    private static float[] segment(float[] vp, float[] a, float[] b) {
        float[] out = new float[8];
        System.arraycopy(clip(vp, a), 0, out, 0, 4);
        System.arraycopy(clip(vp, b), 0, out, 4, 4);
        return out;
    }

    private static JSONArray array(float[] v) throws JSONException {
        JSONArray a = new JSONArray();
        for (float x : v) a.put((double) x);
        return a;
    }
}
