package app.skaitch.survey;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.os.Handler;
import android.os.Looper;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ar.core.ArCoreApk;
import java.io.IOException;
import org.json.JSONException;

/** Room capture (ADR 0024): records posed images of a room aligned on two corners, and lends their files. */
@CapacitorPlugin(name = "RoomCapture")
public class RoomCapturePlugin extends Plugin {
    /** `trial`: debug builds only, while the capture is being tried out. */
    @PluginMethod
    public void availability(PluginCall call) {
        check(call, 0);
    }

    private void check(PluginCall call, int attempt) {
        ArCoreApk.Availability a = ArCoreApk.getInstance().checkAvailability(getContext());
        // The first answer may need a remote query.
        if (a.isTransient() && attempt < 15) {
            new Handler(Looper.getMainLooper()).postDelayed(() -> check(call, attempt + 1), 200);
            return;
        }
        boolean debug = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        call.resolve(new JSObject().put("supported", a.isSupported()).put("trial", debug));
    }

    /** `room`: the start of the capture file (see RoomCapture in core). `texts`: localized interface. */
    @PluginMethod
    public void start(PluginCall call) {
        JSObject room = call.getObject("room"), texts = call.getObject("texts");
        if (room == null || texts == null) {
            call.reject("room and texts are required");
            return;
        }
        Intent intent = new Intent(getContext(), CaptureActivity.class)
            .putExtra(CaptureActivity.ROOM, room.toString())
            .putExtra(CaptureActivity.TEXTS, texts.toString());
        startActivityForResult(call, intent, "captured");
    }

    @PluginMethod
    public void list(PluginCall call) {
        call.resolve(new JSObject().put("captures", CaptureStore.list(getContext())));
    }

    /** Where the files of a capture are, for the web view to read them one at a time. */
    @PluginMethod
    public void files(PluginCall call) {
        try {
            call.resolve(new JSObject().put("files", CaptureStore.files(getContext(), call.getString("id", ""))));
        } catch (JSONException | IllegalArgumentException e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            CaptureStore.remove(getContext(), call.getString("id", ""));
            call.resolve();
        } catch (IllegalArgumentException e) { call.reject(e.getMessage()); }
    }

    /** Deletes one image; the capture stays usable without it. */
    @PluginMethod
    public void removeImage(PluginCall call) {
        try {
            CaptureStore.removeImage(getContext(), call.getString("id", ""), call.getString("file", ""));
            call.resolve();
        } catch (IOException | JSONException | IllegalArgumentException e) { call.reject(e.getMessage()); }
    }

    @ActivityCallback
    private void captured(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            call.resolve(new JSObject().put("id", data.getStringExtra("id")).put("images", data.getIntExtra("images", 0)));
        } else if (data != null && data.hasExtra("error")) {
            call.reject(data.getStringExtra("error"));
        } else {
            call.resolve(new JSObject().put("cancelled", true));
        }
    }
}
