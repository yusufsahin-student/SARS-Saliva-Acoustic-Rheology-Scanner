const paths = {
  home: "M2 13h4l3-9 4 16 3-10 2 3h4",
  connection: "M8 3v5m6-5v5M5 8h12v2a6 6 0 0 1-6 6v5",
  history: "M4 6v5h5 M4 11a8 8 0 1 1 1 7 M12 7v5l3 2",
  files: "M3 7h7l2 2h9v10H3z M3 7V5h7l2 2",
  radio: "M8 6l9 10-5 4V3l5 4L8 17",
  sample: "M10 4a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z M12 9v7",
  start: "M8 5l10 7-10 7z",
  arrow: "M5 12h14m-5-5 5 5-5 5",
};
function icon(name) {
  return (
    '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="' +
    paths[name] +
    '"/></svg>'
  );
}
function head(k, title) {
  return (
    '<div class="sectionTitle">' + icon(k) + "<h2>" + title + "</h2></div>"
  );
}
const events = [];
function logEvent(channel, message) {
  events.unshift({ channel, message, time: Date.now() });
  if (events.length > 12) events.pop();
}
function pill(s, good = false) {
  return (
    '<span class="pill ' +
    (good ? "good" : "") +
    '"><i></i>' +
    esc(s) +
    "</span>"
  );
}
function scope(record) {
  const demo = cfg.source === "Demo" && !record,
    c = record?.curves?.[0],
    mode = record?.top || cfg.top,
    h = c?.h || cfg.hs[0];
  const pts =
    c?.raw ||
    (demo ? simulate(h * 1e7, 30000, h, 101, loads[cfg.scenario]) : []);
  const signal = pts
    .map((p) => [p[0], adm(p, mode)[0] * 1000])
    .filter((p) => p.every(Number.isFinite));
  let graph = '<div class="scopeEmpty">İlk RF taraması bekleniyor</div>',
    frequency = c?.params?.fr;
  if (signal.length > 1) {
    const ys = signal.map((p) => p[1]),
      lo = Math.min(...ys),
      hi = Math.max(...ys),
      peak = ys.indexOf(hi),
      x = (i) =>
        8 +
        (284 * (signal[i][0] - signal[0][0])) /
          (signal.at(-1)[0] - signal[0][0] || 1),
      y = (v) => 77 - (59 * (v - lo)) / (hi - lo || 1);
    const d = signal
      .map(
        (p, i) => (i ? "L" : "M") + x(i).toFixed(2) + " " + y(p[1]).toFixed(2),
      )
      .join(" ");
    if (demo) frequency = fit(pts, mode).fr;
    graph =
      '<svg class="trace" viewBox="0 0 300 87" preserveAspectRatio="none" role="img" aria-label="İletkenlik rezonans eğrisi"><path d="' +
      d +
      ' L292 86H8Z" fill="#88ddbf" opacity=".1"/><path d="M' +
      x(peak) +
      ' 0v87" stroke="#98b7a9" stroke-dasharray="2 4"/><path d="' +
      d +
      '" stroke="#abf0a7" fill="none" stroke-width="2"/><circle cx="' +
      x(peak) +
      '" cy="' +
      y(hi) +
      '" r="3" fill="#d4ff9e"/></svg><div class="axis"><span>' +
      fmt(signal[0][0] / 1e6, 3) +
      "</span><span>f / MHz</span><span>" +
      fmt(signal.at(-1)[0] / 1e6, 3) +
      "</span></div>";
  }
  return (
    '<section class="scope"><div class="scopeTop"><span>Rezonans frekansı</span><em>' +
    esc(
      demo
        ? "Demo eğrisi"
        : record
          ? "Son kayıt · " + record.source
          : "Donanım",
    ) +
    "</em></div><strong>" +
    fmt(frequency / 1e6, 5) +
    ' <small>MHz</small></strong><div class="traceMeta">G(f) · mS <span>' +
    mode +
    " / " +
    h * 10 +
    " MHz</span></div>" +
    graph +
    "</section>"
  );
}
function dashboard() {
  const rr = rows(),
    record = rr.length ? read(rr[0].id) : null;
  return (
    "<h1>Ölçüm istasyonu</h1>" +
    scope(record) +
    '<div class="thermalLabel">Sıcaklık <span>' +
    (cfg.source === "Demo" ? "Demo verisi" : "BLE telemetrisi") +
    '</span></div><div id="thermal"></div>' +
    '<p class="hint" id="combinedStatus">' +
    combinedStatus() +
    "</p>" +
    btn(icon("start") + "Yeni ölçüm başlat", "beginWizard()", "primary run") +
    '<details class="panel"><summary>Ölçüm demosu</summary><p>Saf su ve seçilen numune simüle edilir. İki kayıt Demo olarak saklanır.</p>' +
    select(
      "Numune senaryosu",
      "quickScenario",
      Object.keys(loads),
      cfg.scenario === "Su (Bazal)" ? "Gliserol %20" : cfg.scenario,
    ) +
    btn("Demoyu çalıştır", "runDemo()", "primary") +
    "</details>" +
    '<div class="sectionBar">' +
    head("connection", "Cihazlar") +
    btn("Bağlantıları aç " + icon("arrow"), "go('connection')", "link") +
    '</div><div class="devicePair"><div><small>NanoVNA-H · USB</small>' +
    pill(usb, usb === "Bağlı") +
    "</div><div><small>XIAO · BLE</small>" +
    pill(ble, ble === "Bağlı") +
    "</div></div>" +
    '<details class="panel"><summary>Ölçüm oturumu <b>' +
    esc(cfg.profile) +
    "</b></summary>" +
    profilePicker() +
    (cfg.mode === "lab" ? input("Deney etiketi", "activeTag", cfg.tag) : "") +
    "</details>" +
    head("history", "Son kayıtlar") +
    listHtml(rr.slice(0, 3))
  );
}
function metricRows(pairs) {
  return (
    "<dl>" +
    pairs
      .map(([k, v]) => "<div><dt>" + k + "</dt><dd>" + esc(v) + "</dd></div>")
      .join("") +
    "</dl>"
  );
}
function connectDevice(channel) {
  logEvent(channel, "Bağlantı istendi");
  if (channel === "USB") Tart.usb();
  else Tart.ble();
  render();
}
function disconnectDevice(channel) {
  if (channel === "USB") Tart.closeUsb();
  else Tart.closeBle();
}
let diagnostic = "",
  testing = false;
async function usbTest() {
  if (testing || usb !== "Bağlı") return;
  testing = true;
  diagnostic = "Yanıt bekleniyor…";
  render();
  try {
    const frequencies = (await command("frequencies"))
      .trim()
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .map(Number)
      .filter((n) => n > 0);
    if (!frequencies.length) throw Error("Geçerli frekans yanıtı alınamadı.");
    diagnostic =
      frequencies.length +
      " nokta · " +
      fmt(frequencies[0] / 1e6, 3) +
      "–" +
      fmt(frequencies.at(-1) / 1e6, 3) +
      " MHz";
  } catch (e) {
    diagnostic = e.message;
  } finally {
    testing = false;
    logEvent("USB", diagnostic);
    if (page === "connection") render();
  }
}
function age(stamp) {
  if (!stamp) return "Paket bekleniyor";
  const seconds = Math.floor((Date.now() - stamp) / 1000);
  return seconds < 1 ? "Şimdi" : seconds + " sn önce";
}
function telemetry() {
  return (
    '<div class="grid">' +
    [
      [sample, ts, "Numune", "AIN0"],
      [board, tr, "RF kartı", "AIN1"],
    ]
      .map(
        ([n, t, label, ain]) =>
          '<div class="card"><small>' +
          label +
          " · " +
          ain +
          '</small><b class="metric">' +
          fmt(Date.now() - t < 3500 ? n : null) +
          " °C</b><small>" +
          age(t) +
          "</small></div>",
      )
      .join("") +
    "</div>"
  );
}
function connections() {
  const demo = cfg.source === "Demo",
    u = usb === "Bağlı",
    b = ble === "Bağlı";
  return (
    '<h1>Cihaz bağlantıları</h1><div class="sourceSwitch" aria-label="Ölçüm kaynağı">' +
    ["Demo", "BLE test", "Donanım"]
      .map(
        (s) =>
          '<button aria-pressed="' +
          (cfg.source === s) +
          "\" onclick=\"settings('source','" +
          s +
          "')\">" +
          s +
          "</button>",
      )
      .join("") +
    "</div>" +
    (cfg.source === "BLE test"
      ? '<p class="hint">NanoVNA simüle edilir. İki sıcaklık ESP32 üzerinden alınır.</p>'
      : demo
        ? '<p class="hint">Ölçüm kaynağı simülatör. Fiziksel cihazları kullanmak için Donanım seçin.</p>'
        : '<p class="hint">RF taraması USB üzerinden, sıcaklık telemetrisi Bluetooth üzerinden alınır.</p>') +
    '<article class="instrument"><div class="instrumentTitle"><i>' +
    icon("connection") +
    "</i><div><small>RF ANALİZÖRÜ</small><h2>NanoVNA-H</h2></div>" +
    pill(usb, u) +
    "</div>" +
    metricRows([
      ["Arabirim", "USB-OTG / CDC-ACM"],
      ["Seri hat", "115200 baud · 8N1"],
      ["Hedef VID / PID", "0483 / 5740"],
    ]) +
    "<p>Analizörü açın, veri destekli USB-OTG kablosuyla bağlayın ve Android USB erişim iznini onaylayın.</p>" +
    (!demo
      ? '<div class="row">' +
        (u
          ? btn(
              testing ? "Sorgulanıyor…" : "Seri hattı test et",
              "usbTest()",
              "deviceAction",
            ) + btn("Bağlantıyı kes", "disconnectDevice('USB')")
          : btn("USB cihazını bul", "connectDevice('USB')", "deviceAction")) +
        "</div>"
      : "") +
    (diagnostic && !demo
      ? '<p role="status">' + esc(diagnostic) + "</p>"
      : "") +
    "</article>" +
    '<article class="instrument"><div class="instrumentTitle"><i>' +
    icon("radio") +
    "</i><div><small>SICAKLIK MODÜLÜ</small><h2>XIAO ESP32</h2></div>" +
    pill(ble, b) +
    "</div>" +
    metricRows([
      ["Arabirim", "Bluetooth LE / GATT"],
      ["Aranan cihaz", "TARTads / TART-TEMP*"],
      ["Servis UUID", "19b10000-e8f2-537e-4f6c-d104768a1214"],
      ["Telemetri", "ADS1115 · çift NTC · 1 Hz"],
    ]) +
    '<p id="combinedStatus">' +
    combinedStatus() +
    '</p><div id="bleTelemetry">' +
    telemetry() +
    "</div><p>Bluetooth’u açın, XIAO’ya güç verin ve yakındaki cihazlar iznini onaylayın.</p>" +
    (!demo
      ? b
        ? btn("Bağlantıyı kes", "disconnectDevice('BLE')")
        : btn("BLE cihazını ara", "connectDevice('BLE')", "deviceAction")
      : "") +
    "</article>" +
    '<article class="panel">' +
    head("history", "Bağlantı günlüğü") +
    (events.length
      ? events
          .map(
            (e) =>
              '<div class="event"><time>' +
              new Date(e.time).toLocaleTimeString("tr-TR") +
              "</time><b>" +
              e.channel +
              "</b><span>" +
              esc(e.message) +
              "</span></div>",
          )
          .join("")
      : "<p>Bu oturumda bağlantı olayı yok.</p>") +
    "</article>" +
    btn(
      "Kalibrasyon ve tarama ayarları " + icon("arrow"),
      "go('calibration')",
      "wide",
    ) +
    '<details class="panel"><summary>Bağlantı sorunları</summary><p><b>USB görünmüyor</b><br>Kablonun veri taşıdığını ve telefonun USB host / OTG desteklediğini kontrol edin.</p><p><b>ESP32 görünmüyor</b><br>Başka bir uygulamadaki BLE bağlantısını kapatın. ESP32’yi yeniden başlatıp taramayı tekrarlayın. Uygulama TART sıcaklık servisini, TARTads ve TART-TEMP adlarını tanır.</p><p>Son paket 3,5 saniyeyi aşarsa sıcaklık alanı boşalır.</p></details>'
  );
}
function calibrationPage() {
  return (
    btn("‹ Bağlantılara dön", "go('connection')", "link") +
    '<h1>Kalibrasyon</h1><div class="panel">' +
    (cfg.source === "Demo"
      ? select("Demo senaryosu", "scenario", Object.keys(loads), cfg.scenario)
      : "") +
    select("SOL slotu", "slot", [0, 1, 2, 3, 4], cfg.slot) +
    "<small>Seçili slot donanım taramasından önce geri çağrılır.</small>" +
    select("Referans türü", "refKind", ["Saf su", "Kuru kristal"], refKind) +
    btn("Referans taraması kaydet", "referenceScan()", "primary") +
    '</div><div class="panel">' +
    labSettings() +
    "</div>" +
    btn("Deneysel sapma eşikleri", "setBands()", "wide")
  );
}
