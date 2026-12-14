package org.tart.instrument;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebView;

public class MainActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(0xff102c31);
        getWindow().setNavigationBarColor(0xff102c31);
        WebView screen = new WebView(this);
        screen.getSettings().setJavaScriptEnabled(true);
        screen.getSettings().setDomStorageEnabled(true);
        screen.getSettings().setBlockNetworkLoads(true);
        setContentView(screen);
        screen.loadUrl("file:///android_asset/index.html");
    }
}
