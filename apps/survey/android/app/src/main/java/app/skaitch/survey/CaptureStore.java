package app.skaitch.survey;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.media.Image;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Files of one capture: private storage left out of cloud backups, since they show someone's home.
 * The JPEGs are encoded here without EXIF: no GPS position, no device name.
 */
final class CaptureStore {
    final String id;
    private final File dir;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicInteger pending = new AtomicInteger();
    private volatile IOException failure;

    CaptureStore(Context context, String id) throws IOException {
        this.id = id;
        // Images left by a capture that never ended (app killed while filming).
        removeUnfinished(context);
        dir = new File(root(context), id);
        if (!new File(dir, "images").mkdirs()) throw new IOException("Cannot create " + dir);
    }

    private static File root(Context context) {
        return new File(context.getNoBackupFilesDir(), "captures");
    }

    private static void removeUnfinished(Context context) {
        File[] all = root(context).listFiles();
        if (all != null) for (File d : all) if (!new File(d, "capture.json").exists()) delete(d);
    }

    /** The finished captures of this phone, with the survey and room each was filmed for. */
    static JSONArray list(Context context) {
        JSONArray all = new JSONArray();
        File[] dirs = root(context).listFiles();
        if (dirs != null) for (File d : dirs) {
            try {
                JSONObject c = new JSONObject(new String(Files.readAllBytes(new File(d, "capture.json").toPath()), StandardCharsets.UTF_8));
                all.put(new JSONObject().put("id", d.getName()).put("surveyId", c.getString("surveyId")).put("roomId", c.getString("roomId"))
                    .put("startedAt", c.getString("startedAt")).put("images", c.getJSONArray("images").length()));
            } catch (IOException | JSONException e) { /* unfinished */ }
        }
        return all;
    }

    /** Files of one capture, `path` relative to it; none when it is not on this phone. */
    static JSONArray files(Context context, String id) throws JSONException {
        JSONArray all = new JSONArray();
        File dir = directory(context, id), description = new File(dir, "capture.json");
        if (!description.exists()) return all;
        all.put(file("capture.json", description));
        File[] images = new File(dir, "images").listFiles();
        if (images != null) for (File f : images) all.put(file("images/" + f.getName(), f));
        return all;
    }

    private static JSONObject file(String path, File f) throws JSONException {
        return new JSONObject().put("path", path).put("bytes", f.length()).put("uri", f.getAbsolutePath());
    }

    static void remove(Context context, String id) {
        delete(directory(context, id));
    }

    /** Takes the image out of the description first: a deletion cut short leaves an unused file, not a missing image. */
    static void removeImage(Context context, String id, String file) throws IOException, JSONException {
        if (!file.matches("images/[A-Za-z0-9_-]+\\.jpg")) throw new IllegalArgumentException("Not an image: " + file);
        File dir = directory(context, id), description = new File(dir, "capture.json"), next = new File(dir, "capture.json.tmp");
        JSONObject c = new JSONObject(new String(Files.readAllBytes(description.toPath()), StandardCharsets.UTF_8));
        JSONArray all = c.getJSONArray("images"), kept = new JSONArray();
        for (int i = 0; i < all.length(); i++) if (!all.getJSONObject(i).getString("file").equals(file)) kept.put(all.get(i));
        c.put("images", kept);
        JSONArray tiles = c.optJSONArray("tiles");
        if (tiles != null) for (int i = 0; i < tiles.length(); i++) {
            JSONArray seenOn = tiles.getJSONObject(i).getJSONArray("images"), left = new JSONArray();
            for (int k = 0; k < seenOn.length(); k++) if (!seenOn.getString(k).equals(file)) left.put(seenOn.get(k));
            tiles.getJSONObject(i).put("images", left);
        }
        Files.write(next.toPath(), c.toString().getBytes(StandardCharsets.UTF_8));
        Files.move(next.toPath(), description.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        Files.deleteIfExists(new File(dir, file).toPath());
    }

    private static File directory(Context context, String id) {
        if (!id.matches("[A-Za-z0-9_-]+")) throw new IllegalArgumentException("Not a capture: " + id);
        return new File(root(context), id);
    }

    private static void delete(File f) {
        File[] inside = f.listFiles();
        if (inside != null) for (File x : inside) delete(x);
        f.delete();
    }

    boolean busy() { return pending.get() >= 3; }

    interface Painter {
        void paint(TileGrid.Picture picture);
    }

    /** Copies the image now (it must be closed quickly); encodes it and paints the tiles in the background. */
    void save(Image image, String file, @Nullable Painter painter) {
        final int w = image.getWidth(), h = image.getHeight();
        final byte[][] data = new byte[3][];
        final int[] row = new int[3], pixel = new int[3];
        for (int i = 0; i < 3; i++) {
            Image.Plane plane = image.getPlanes()[i];
            ByteBuffer b = plane.getBuffer();
            data[i] = new byte[b.remaining()];
            b.get(data[i]);
            row[i] = plane.getRowStride();
            pixel[i] = plane.getPixelStride();
        }
        pending.incrementAndGet();
        worker.execute(() -> {
            try (FileOutputStream out = new FileOutputStream(new File(dir, file))) {
                byte[] nv21 = new byte[w * h * 3 / 2];
                for (int y = 0; y < h; y++) System.arraycopy(data[0], y * row[0], nv21, y * w, w);
                for (int y = 0, o = w * h; y < h / 2; y++) for (int x = 0; x < w / 2; x++) {
                    nv21[o++] = data[2][y * row[2] + x * pixel[2]];
                    nv21[o++] = data[1][y * row[1] + x * pixel[1]];
                }
                if (!new YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(new Rect(0, 0, w, h), 90, out))
                    throw new IOException("JPEG encoding failed");
                if (painter != null) painter.paint((x, y) -> color(nv21, w, h, x, y));
            } catch (IOException e) {
                failure = e;
            } finally {
                pending.decrementAndGet();
            }
        });
    }

    /** Paints the tiles later on, from an image already saved. */
    void paint(String file, Painter painter) {
        worker.execute(() -> {
            Bitmap image = BitmapFactory.decodeFile(new File(dir, file).getPath());
            if (image == null) return; // its own failure is already recorded
            int w = image.getWidth();
            int[] pixels = new int[w * image.getHeight()];
            image.getPixels(pixels, 0, w, 0, 0, w, image.getHeight());
            image.recycle();
            painter.paint((x, y) -> pixels[y * w + x]);
        });
    }

    /** Full-range BT.601, as in the JPEG. */
    private static int color(byte[] nv21, int w, int h, int x, int y) {
        int chroma = w * h + (y / 2) * w + (x & ~1);
        float l = nv21[y * w + x] & 0xFF, cr = (nv21[chroma] & 0xFF) - 128, cb = (nv21[chroma + 1] & 0xFF) - 128;
        return 0xFF000000 | channel(l + 1.402f * cr) << 16 | channel(l - 0.344f * cb - 0.714f * cr) << 8 | channel(l + 1.772f * cb);
    }

    private static int channel(float v) {
        return Math.max(0, Math.min(255, Math.round(v)));
    }

    /** Waits for the images: after this the tiles no longer change. */
    void complete() throws IOException, InterruptedException {
        worker.shutdown();
        if (!worker.awaitTermination(20, TimeUnit.SECONDS)) throw new IOException("Images still being written");
        if (failure != null) throw failure;
    }

    /** Written last: a capture without its description is incomplete. */
    void describe(JSONObject capture) throws IOException {
        try (FileOutputStream out = new FileOutputStream(new File(dir, "capture.json"))) {
            out.write(capture.toString().getBytes(StandardCharsets.UTF_8));
        }
    }

    void discard() {
        worker.shutdownNow();
        try { worker.awaitTermination(2, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        delete(dir);
    }
}
