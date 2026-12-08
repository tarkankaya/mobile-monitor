package com.mobilemonitor.highlight;

import android.app.*;
import android.content.Intent;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.view.*;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Local ADB companion. No accessibility service, touch injection or external network. */
public class HighlightService extends Service {
    private final Handler main = new Handler(Looper.getMainLooper());
    private WindowManager windows;
    private View overlay;
    private ServerSocket server;
    private volatile String token = "";
    private volatile boolean alive = true;
    private long lastContact;
    private final Runnable clear = () -> { if (overlay != null) overlay.setVisibility(View.INVISIBLE); };
    private final Runnable watchdog = new Runnable() {
        public void run() {
            if (SystemClock.elapsedRealtime() - lastContact > 30000) stopSelf();
            else main.postDelayed(this, 5000);
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        NotificationManager nm = (NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel("monitor", "Script selection", NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, "monitor")
            .setContentTitle("Mobile Monitor: script selection")
            .setContentText("Highlights the area selected in your browser")
            .setSmallIcon(android.R.drawable.ic_menu_view).build());
        windows = (WindowManager)getSystemService(WINDOW_SERVICE);
        lastContact = SystemClock.elapsedRealtime();
        main.postDelayed(watchdog, 5000);
        new Thread(() -> serve(), "monitor-highlight").start();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.hasExtra("token")) token = intent.getStringExtra("token");
        lastContact = SystemClock.elapsedRealtime();
        return START_NOT_STICKY;
    }

    private void serve() {
        try {
            server = new ServerSocket();
            server.setReuseAddress(true);
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 18765), 8);
            while (alive) {
                try (Socket socket = server.accept()) {
                    socket.setSoTimeout(2000);
                    BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), "UTF-8"));
                    String line = reader.readLine();
                    JSONObject request = new JSONObject(line == null ? "{}" : line);
                    JSONObject result = new JSONObject();
                    if (!token.isEmpty() && token.equals(request.optString("token"))) {
                        lastContact = SystemClock.elapsedRealtime();
                        CountDownLatch done = new CountDownLatch(1);
                        main.post(() -> {
                            try {
                                if ("highlight".equals(request.optString("action"))) show(request);
                                else if ("clear".equals(request.optString("action"))) clear.run();
                                result.put("ok", true);
                            } catch (Exception e) {
                                try { result.put("error", e.toString()); } catch (Exception ignored) {}
                            } finally { done.countDown(); }
                        });
                        if (!done.await(2, TimeUnit.SECONDS)) result.put("error", "Overlay update timed out");
                    } else result.put("error", "Invalid session");
                    socket.getOutputStream().write((result.toString() + "\n").getBytes("UTF-8"));
                } catch (Exception ignored) { /* A disconnected browser must not kill the service. */ }
            }
        } catch (Exception e) { main.post(() -> stopSelf()); }
    }

    private void show(JSONObject data) throws Exception {
        int left = Math.max(0, data.getInt("left"));
        int top = Math.max(0, data.getInt("top"));
        int width = Math.max(8, data.getInt("right") - left);
        int height = Math.max(8, data.getInt("bottom") - top);
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(width, height,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE |
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.LEFT;
        p.x = left; p.y = top; p.alpha = 0.75f;
        if (Build.VERSION.SDK_INT >= 28) p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        if (overlay == null) {
            overlay = new View(this);
            GradientDrawable border = new GradientDrawable();
            border.setColor(Color.argb(55, 20, 184, 166));
            border.setStroke(6, Color.rgb(20, 184, 166));
            overlay.setBackground(border);
            overlay.setWillNotDraw(false);
            overlay.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            windows.addView(overlay, p);
        } else windows.updateViewLayout(overlay, p);
        overlay.setVisibility(View.VISIBLE);
        main.removeCallbacks(clear);
        main.postDelayed(clear, 1500);
    }

    @Override public void onDestroy() {
        alive = false;
        main.removeCallbacksAndMessages(null);
        try { if (server != null) server.close(); } catch (IOException ignored) {}
        if (overlay != null) windows.removeView(overlay);
        stopForeground(true);
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
