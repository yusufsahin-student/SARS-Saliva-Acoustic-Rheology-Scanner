package org.tart.instrument;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.os.*;
import java.util.*;
import org.json.*;

final class Radio {
  final MainActivity a;
  BluetoothLeScanner scanner;
  BluetoothGatt gatt;
  BluetoothGattCharacteristic control;
  final Queue<BluetoothGattCharacteristic> queue = new ArrayDeque<>();
  final Handler handler = new Handler(Looper.getMainLooper());
  Radio(MainActivity a) { this.a = a; }
  void start() {
    String[] perms =
        Build.VERSION.SDK_INT >= 31
            ? new String[] {"android.permission.BLUETOOTH_SCAN",
                            "android.permission.BLUETOOTH_CONNECT"}
            : new String[] {"android.permission.ACCESS_FINE_LOCATION"};
    for (String p : perms)
      if (a.checkSelfPermission(p) != 0) {
        a.requestPermissions(perms, 9);
        return;
      }
    try {
      close();
      BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
      if (adapter == null || !adapter.isEnabled())
        throw new Exception("Bluetooth kapalı");
      scanner = adapter.getBluetoothLeScanner();
      scanner.startScan(scan);
      a.emit("ble", "Aranıyor");
      handler.postDelayed(() -> {
        if (scanner != null) {
          stop();
          a.emit("ble", "Cihaz bulunamadı");
        }
      }, 12000);
    } catch (Exception e) {
      a.emit("ble", e.toString());
    }
  }
  final ScanCallback scan = new ScanCallback() {
    public void onScanResult(int t, ScanResult r) {
      String name = r.getDevice().getName();
      if (scanner != null && name != null && name.startsWith("TART-TEMP")) {
        stop();
        gatt = r.getDevice().connectGatt(a, false, callbacks,
                                         BluetoothDevice.TRANSPORT_LE);
      }
    }
    public void onScanFailed(int e) {
      stop();
      a.emit("ble", "Tarama hatası " + e);
    }
  };
  void stop() {
    handler.removeCallbacksAndMessages(null);
    if (scanner != null) {
      scanner.stopScan(scan);
      scanner = null;
    }
  }
  final BluetoothGattCallback callbacks = new BluetoothGattCallback() {
    public void onConnectionStateChange(BluetoothGatt g, int status,
                                        int state) {
      if (g != gatt)
        return;
      if (state == 2) {
        if (!g.requestMtu(128))
          g.discoverServices();
      } else if (state == 0) {
        control = null;
        a.emit("ble", "Bağlı değil");
      }
    }
    public void onMtuChanged(BluetoothGatt g, int mtu, int status) {
      g.discoverServices();
    }
    public void onServicesDiscovered(BluetoothGatt g, int status) {
      queue.clear();
      control = null;
      for (BluetoothGattService s : g.getServices()) {
        if (s.getUuid().toString().startsWith("0000"))
          continue;
        for (BluetoothGattCharacteristic c : s.getCharacteristics()) {
          int p = c.getProperties();
          if ((p & 16) != 0)
            queue.add(c);
          if ((p & 8) != 0 || (p & 4) != 0)
            control = c;
        }
      }
      if (queue.isEmpty())
        a.emit("ble", "Telemetri bulunamadı");
      else
        subscribe(g);
    }
    public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d,
                                  int status) {
      if (status == 0)
        subscribe(g);
      else
        a.emit("ble", "Abonelik başarısız");
    }
    public void onCharacteristicChanged(BluetoothGatt g,
                                        BluetoothGattCharacteristic c) {
      if (g != gatt)
        return;
      try {
        JSONObject j = new JSONObject(new String(c.getValue(), "UTF-8"));
        j.put("uuid", c.getUuid().toString());
        a.emit("temperature", j.toString());
      } catch (Exception ignored) {
      }
    }
  };
  void subscribe(BluetoothGatt g) {
    BluetoothGattCharacteristic c = queue.poll();
    if (c == null) {
      a.emit("ble", "Bağlı");
      return;
    }
    BluetoothGattDescriptor d = c.getDescriptor(
        UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"));
    if (d != null && g.setCharacteristicNotification(c, true)) {
      d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
      if (g.writeDescriptor(d))
        return;
    }
    a.emit("ble", "Abonelik başarısız");
  }
  boolean control(String s) {
    if (gatt == null || control == null ||
        !(s.equals("PAUSE") || s.equals("RESUME")))
      return false;
    control.setWriteType((control.getProperties() & 8) != 0 ? 2 : 1);
    control.setValue(s);
    return gatt.writeCharacteristic(control);
  }
  void close() {
    stop();
    if (gatt != null) {
      gatt.close();
      gatt = null;
    }
    control = null;
  }
}
