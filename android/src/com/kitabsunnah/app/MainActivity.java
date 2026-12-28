package com.kitabsunnah.app;

import android.app.Activity;
import android.content.res.AssetManager;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;

/**
 * Serves the bundled web app from assets/www over 127.0.0.1 so that fetch(),
 * ES modules and the service worker all behave as they do on a real origin.
 */
public class MainActivity extends Activity {

    private static final String TAG = "KitabSunnah";

    private ServerSocket server;
    private int port;
    private String failure;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            server = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
            port = server.getLocalPort();
            Log.i(TAG, "local server on 127.0.0.1:" + port);
            Thread t = new Thread(new Runnable() {
                public void run() {
                    while (true) {
                        try {
                            final Socket c = server.accept();
                            Thread h = new Thread(new Runnable() {
                                public void run() { handle(c); }
                            });
                            h.setDaemon(true);
                            h.start();
                        } catch (IOException e) {
                            return;
                        }
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        } catch (Exception e) {
            port = -1;
            failure = e.getClass().getName() + ": " + e.getMessage();
            Log.e(TAG, "local server failed: " + failure, e);
        }

        WebView web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        web.setWebViewClient(new WebViewClient());
        setContentView(web);
        if (port > 0) {
            web.loadUrl("http://127.0.0.1:" + port + "/index.html");
        } else {
            String detail = failure == null ? "المنفذ لم يُفتح (سبب غير معروف)" : failure;
            detail = detail.replace("&", "&amp;").replace("<", "&lt;");
            web.loadData("<html dir=rtl><body style='font-family:sans-serif;padding:24px;line-height:1.9'>"
                    + "<b>تعذّر تشغيل الخادم الداخلي للتطبيق.</b><br>السبب: " + detail
                    + "</body></html>", "text/html; charset=utf-8", "UTF-8");
        }
    }

    private static String contentType(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".gz")) return "application/gzip";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    private void handle(Socket c) {
        try {
            InputStream in = c.getInputStream();
            StringBuilder head = new StringBuilder();
            int b;
            while ((b = in.read()) != -1) {
                head.append((char) b);
                if (head.length() > 4 && head.substring(head.length() - 4).equals("\r\n\r\n")) break;
                if (head.length() > 8192) break;
            }
            String first = head.toString().split("\r\n")[0];
            String[] parts = first.split(" ");
            String path = parts.length > 1 ? parts[1] : "/";
            int q = path.indexOf('?');
            if (q >= 0) path = path.substring(0, q);
            if (path.equals("/") || path.isEmpty()) path = "/index.html";

            AssetManager am = getAssets();
            InputStream is;
            try {
                is = am.open("www" + path);
            } catch (IOException e) {
                is = null;
            }
            OutputStream os = c.getOutputStream();
            if (is == null) {
                byte[] body = "404".getBytes("UTF-8");
                os.write(("HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: "
                        + body.length + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
                os.write(body);
            } else {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] tmp = new byte[65536];
                int n;
                while ((n = is.read(tmp)) > 0) buf.write(tmp, 0, n);
                is.close();
                byte[] data = buf.toByteArray();
                os.write(("HTTP/1.1 200 OK\r\nContent-Type: " + contentType(path)
                        + "\r\nContent-Length: " + data.length
                        + "\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
                os.write(data);
            }
            os.flush();
            c.close();
        } catch (Exception e) {
            try { c.close(); } catch (IOException ignored) { }
        }
    }

    @Override
    protected void onDestroy() {
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        super.onDestroy();
    }
}
