package org.tart.instrument;
import android.app.PendingIntent;
import android.content.*;
import android.hardware.usb.*;
import android.os.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

final class SerialVna {
  final MainActivity a;
  final UsbManager manager;
  final String action = "org.tart.instrument.USB";
  UsbDevice device;
  UsbDeviceConnection port;
  UsbEndpoint in, out;
  final BroadcastReceiver receiver = new BroadcastReceiver() {
    public void onReceive(Context c, Intent i) {
      UsbDevice d = i.getParcelableExtra(UsbManager.EXTRA_DEVICE);
      if (d == null || !d.equals(device))
        return;
      if (action.equals(i.getAction()) && manager.hasPermission(d))
        connect(d);
      else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(i.getAction()))
        disconnect();
      else
        a.emit("usb", "İzin verilmedi");
    }
  };
  SerialVna(MainActivity a) {
    this.a = a;
    manager = (UsbManager)a.getSystemService(Context.USB_SERVICE);
    IntentFilter f = new IntentFilter(action);
    f.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
    if (Build.VERSION.SDK_INT >= 33)
      a.registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
    else
      a.registerReceiver(receiver, f);
  }
  void open() {
    for (UsbDevice d : manager.getDeviceList().values())
      if (d.getVendorId() == 0x483 && d.getProductId() == 0x5740) {
        device = d;
        if (manager.hasPermission(d))
          connect(d);
        else
          manager.requestPermission(
              d, PendingIntent.getBroadcast(
                     a, 0, new Intent(action).setPackage(a.getPackageName()),
                     Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE
                                                 : 0));
        return;
      }
    a.emit("usb", "NanoVNA bulunamadı");
  }
  synchronized void connect(UsbDevice d) {
    disconnect();
    try {
      port = manager.openDevice(d);
      if (port == null)
        throw new IOException("USB açılamadı");
      UsbInterface ctl = null, bulk = null;
      for (int i = 0; i < d.getInterfaceCount(); i++) {
        UsbInterface f = d.getInterface(i);
        if (f.getInterfaceClass() == 2)
          ctl = f;
        if (f.getInterfaceClass() == 10)
          bulk = f;
      }
      if (ctl == null || bulk == null || !port.claimInterface(ctl, true) ||
          !port.claimInterface(bulk, true))
        throw new IOException("CDC-ACM arabirimi açılamadı");
      byte[] rate = {0, (byte)194, 1, 0, 0, 0, 8};
      if (port.controlTransfer(0x21, 0x20, 0, ctl.getId(), rate, 7, 1000) != 7)
        throw new IOException("115200 8N1 ayarlanamadı");
      port.controlTransfer(0x21, 0x22, 3, ctl.getId(), null, 0, 1000);
      for (int i = 0; i < bulk.getEndpointCount(); i++) {
        UsbEndpoint e = bulk.getEndpoint(i);
        if (e.getType() != 2)
          continue;
        if (e.getDirection() == 128)
          in = e;
        else
          out = e;
      }
      if (in == null || out == null)
        throw new IOException("USB uç noktaları eksik");
      a.emit("usb", "Bağlı");
    } catch (Exception e) {
      disconnect();
      a.emit("usb", e.getMessage());
    }
  }
  synchronized String command(String cmd) throws IOException {
    if (port == null)
      throw new IOException("USB bağlı değil");
    if (!cmd.matches("(scan|sweep) [0-9 ]+|frequencies|data [01]|recall [0-4]"))
      throw new IOException("Komut geçersiz");
    byte[] b = new byte[4096];
    for (int i = 0; i < 8 && port.bulkTransfer(in, b, b.length, 15) > 0; i++) {
    }
    byte[] tx = (cmd + "\r\n").getBytes(StandardCharsets.US_ASCII);
    if (port.bulkTransfer(out, tx, tx.length, 1000) != tx.length)
      throw new IOException("USB yazma hatası");
    StringBuilder s = new StringBuilder();
    long end = SystemClock.elapsedRealtime() + 9000;
    while (SystemClock.elapsedRealtime() < end && s.length() < 120000) {
      int n = port.bulkTransfer(in, b, b.length, 250);
      if (n > 0) {
        s.append(new String(b, 0, n, StandardCharsets.US_ASCII));
        if (s.toString().trim().endsWith("ch>"))
          return s.toString();
      }
    }
    throw new IOException("NanoVNA yanıt zaman aşımı");
  }
  synchronized void disconnect() {
    if (port != null)
      port.close();
    port = null;
    in = out = null;
    a.emit("usb", "Bağlı değil");
  }
  void close() {
    a.unregisterReceiver(receiver);
    disconnect();
  }
}
