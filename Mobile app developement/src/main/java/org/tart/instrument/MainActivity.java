package org.tart.instrument;
import android.app.*;
import android.content.*;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.hardware.usb.*;
import android.os.*;
import android.webkit.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.*;

public class MainActivity extends Activity {
  WebView view;
  SQLiteDatabase db;
  Radio radio;
  SerialVna vna;
  final ExecutorService worker = Executors.newSingleThreadExecutor();
  String pendingFile;
  void emit(String key, String value) {
    runOnUiThread(
        ()
            -> view.evaluateJavascript("window.nativeEvent && nativeEvent(" +
                                           JSONObject.quote(key) + "," +
                                           JSONObject.quote(value) + ")",
                                       null));
  }
  public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().setStatusBarColor(0xff102d32);
    db = openOrCreateDatabase("tart.db", MODE_PRIVATE, null);
    db.execSQL("CREATE TABLE IF NOT EXISTS scans(id TEXT PRIMARY KEY, " +
               "summary TEXT NOT NULL, body TEXT NOT NULL)");
    radio = new Radio(this);
    vna = new SerialVna(this);
    view = new WebView(this);
    view.getSettings().setJavaScriptEnabled(true);
    view.getSettings().setDomStorageEnabled(true);
    view.getSettings().setBlockNetworkLoads(true);
    view.getSettings().setAllowFileAccessFromFileURLs(false);
    view.setWebChromeClient(new WebChromeClient());
    view.setWebViewClient(new WebViewClient() {
      public boolean shouldOverrideUrlLoading(WebView v, String url) {
        return true;
      }
    });
    view.addJavascriptInterface(new Bridge(), "Tart");
    setContentView(view);
    view.loadUrl("file:///android_asset/index.html");
  }
  public class Bridge {
    @JavascriptInterface
    public void save(String id, String summary, String body) {
      db.execSQL("INSERT OR REPLACE INTO scans VALUES(?,?,?)",
                 new Object[] {id, summary, body});
    }
    @JavascriptInterface
    public String list() {
      JSONArray a = new JSONArray();
      try (Cursor c = db.rawQuery(
               "SELECT summary FROM scans ORDER BY rowid DESC", null)) {
        while (c.moveToNext())
          a.put(new JSONObject(c.getString(0)));
      } catch (JSONException e) {
        throw new IllegalStateException(e);
      }
      return a.toString();
    }
    @JavascriptInterface
    public String get(String id) {
      try (Cursor c = db.rawQuery("SELECT body FROM scans WHERE id=?",
                                  new String[] {id})) {
        return c.moveToFirst() ? c.getString(0) : "null";
      }
    }
    @JavascriptInterface
    public void usb() {
      runOnUiThread(() -> vna.open());
    }
    @JavascriptInterface
    public void closeUsb(){ worker.submit(() -> vna.disconnect()); }
    @JavascriptInterface
    public void closeBle(){ runOnUiThread(() -> { radio.close(); emit("ble","Bağlı değil"); }); }
    @JavascriptInterface
    public void ble() {
      runOnUiThread(() -> radio.start());
    }
    @JavascriptInterface
    public boolean control(String s) {
      return radio.control(s);
    }
    @JavascriptInterface
    public void request(int id, String cmd) {
      worker.submit(() -> {
        try {
          emit("reply", new JSONArray()
                            .put(id)
                            .put(true)
                            .put(vna.command(cmd))
                            .toString());
        } catch (Exception e) {
          emit("reply",
               new JSONArray().put(id).put(false).put(e.toString()).toString());
        }
      });
    }
    @JavascriptInterface
    public void fileOpen() {
      runOnUiThread(()
                        -> startActivityForResult(
                            new Intent(Intent.ACTION_OPEN_DOCUMENT)
                                .setType("*/*")
                                .addCategory(Intent.CATEGORY_OPENABLE),
                            2));
    }
    @JavascriptInterface
    public void fileSave(String name, String data) {
      runOnUiThread(() -> {
        pendingFile = data;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                   .setType("application/octet-stream")
                                   .putExtra(Intent.EXTRA_TITLE, name),
                               3);
      });
    }
  }
  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    if (result != RESULT_OK || data == null) {
      pendingFile = null;
      return;
    }
    try {
      if (code == 3) {
        try (OutputStream o =
                 getContentResolver().openOutputStream(data.getData(), "wt")) {
          o.write(pendingFile.getBytes(StandardCharsets.UTF_8));
        }
        pendingFile = null;
        emit("message", "Dosya kaydedildi.");
      }
      if (code == 2) {
        try (InputStream in =
                 getContentResolver().openInputStream(data.getData());
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
          byte[] buf = new byte[8192];
          int n;
          while ((n = in.read(buf)) != -1) {
            if (out.size() + n > 1500000)
              throw new IOException("Dosya 1,5 MB sınırını aşıyor.");
            out.write(buf, 0, n);
          }
          emit("import", out.toString("UTF-8"));
        }
      }
    } catch (Exception e) {
      emit("message", e.toString());
    }
  }
  @Override
  public void onRequestPermissionsResult(int id, String[] keys, int[] status) {
    super.onRequestPermissionsResult(id, keys, status);
    if (id == 9) {
      for (int s : status)
        if (s != 0) {
          emit("message", "Bluetooth izni verilmedi.");
          return;
        }
      radio.start();
    }
  }
  @Override
  public void onBackPressed() {
    view.evaluateJavascript("goBack()", null);
  }
  @Override
  protected void onDestroy() {
    radio.close();
    vna.close();
    worker.shutdownNow();
    super.onDestroy();
  }
}
