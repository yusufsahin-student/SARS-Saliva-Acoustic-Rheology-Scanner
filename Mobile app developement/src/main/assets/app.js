"use strict";
const $ = (id) => document.getElementById(id),
  esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const fmt = (n, d = 2) =>
  Number.isFinite(n)
    ? n.toLocaleString("tr-TR", {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })
    : "—";
const profiles = JSON.parse(localStorage.profiles || '["Profil 1"]');
let cfg = Object.assign(
  {
    profile: profiles[0],
    source: "Demo",
    mode: "lab",
    top: "S11",
    hs: [1, 3],
    slot: 0,
    span: 30000,
    scenario: "Su (Bazal)",
    tag: "",
    repeat: 1,
  },
  JSON.parse(localStorage.settings || "{}"),
);
const persist = () => (localStorage.settings = JSON.stringify(cfg));
const loads = {
  "Su (Bazal)": 0,
  "Gliserol %20": 3,
  "Yapay Tükürük 1x": 1,
  "Yapay Tükürük 2x": 2,
  "Yapay Tükürük 4x": 4,
};
const options = (arr, sel) =>
  arr
    .map(
      (v) =>
        "<option " + (v == sel ? "selected" : "") + ">" + esc(v) + "</option>",
    )
    .join("");
const btn = (s, fn, cls = "") =>
  '<button class="' + cls + '" onclick="' + fn + '">' + s + "</button>";
const select = (label, id, arr, val) =>
  "<label>" +
  label +
  '<select id="' +
  id +
  '">' +
  options(arr, val) +
  "</select></label>";
const input = (label, id, val, type = "text", extra = "") =>
  "<label>" +
  label +
  '<input id="' +
  id +
  '" type="' +
  type +
  '" value="' +
  esc(val) +
  '" ' +
  extra +
  "></label>";
const disclaimer =
  "Araştırma ve ön tarama prototipidir; tıbbi tanı yerine geçmez";
let page = "home",
  busy = false,
  step = 1,
  draft = {},
  current = null,
  refKind = "Saf su",
  usb = "Bağlı değil",
  ble = "Bağlı değil",
  sample = null,
  board = null,
  ts = 0,
  tr = 0,
  temps = [],
  sequence = 0,
  requests = {},
  lastTrace = null,
  progress = "",
  days = 7,
  hindex = 0,
  curve = "G",
  noticeTimer;
const listing = () => JSON.parse(Tart.list()),
  read = (id) => JSON.parse(Tart.get(id));
function rows() {
  return listing().filter((r) => r.profile === cfg.profile);
}
function notify(s) {
  $("notice").textContent = s;
  $("notice").hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("notice").hidden = true), 5000);
}
function settings(k, v) {
  cfg[k] = v;
  persist();
  render();
}
function go(p) {
  if (busy) {
    notify("Taramanın tamamlanmasını bekleyin.");
    return;
  }
  if (
    page === "wizard" &&
    p !== "wizard" &&
    !confirm("Ölçüm sihirbazından çıkılsın mı?")
  )
    return;
  page = p;
  window.scrollTo(0, 0);
  render();
}
function goBack() {
  if (page === "calibration") return go("connection");
  if (page === "wizard" && step > 1 && step < 4) {
    step--;
    render();
  } else go("home");
}
function nativeEvent(k, v) {
  if (k === "reply") {
    const [id, ok, msg] = JSON.parse(v),
      p = requests[id];
    if (p) {
      delete requests[id];
      ok ? p.resolve(msg) : p.reject(Error(msg));
    }
    return;
  }
  if (k === "temperature") {
    let j = JSON.parse(v),
      now = Date.now();
    if (Number.isFinite(j.t_num) && Number.isFinite(j.t_rf)) {
      sample = j.t_num;
      board = j.t_rf;
      ts = tr = now;
      sampleTest = boardTest = Boolean(j.test);
    } else if (j.uuid.startsWith("19b10001")) {
      sample = j.ok === 1 ? j.t : null;
      ts = now;
      sampleTest = Boolean(j.test);
    } else if (j.uuid.startsWith("19b10002")) {
      board = j.ok === 1 ? j.t : null;
      tr = now;
      boardTest = Boolean(j.test);
    }
    collectPair();
    return;
  }
  if (k === "usb" || k === "ble") logEvent(k.toUpperCase(), v);
  if (k === "usb") {
    if (recording && cfg.source === "Donanım" && v !== "Bağlı")
      recording.interrupted = true;
    usb = v;
    diagnostic = "";
  }
  if (k === "ble") {
    ble = v;
    if (v !== "Bağlı") {
      ts = tr = pairedSample = pairedBoard = 0;
      latestPair = null;
      if (recording) recording.interrupted = true;
    }
  }
  if (k === "import") {
    try {
      importFile(v);
    } catch (e) {
      notify(e.message);
    }
    return;
  }
  if (k === "message") {
    notify(v);
    return;
  }
  if (page === "connection" || page === "home") render();
}
function command(cmd) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    requests[id] = { resolve, reject };
    Tart.request(id, cmd);
  });
}
const numericLines = (s) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/).map(Number))
    .filter(
      (r) =>
        (r.every(Number.isFinite) && r.some((n) => n !== 0)) ||
        (r.length === 2 && r.every((n) => n === 0)),
    );
const mock = {
  temp: () => [
    24.63 + 0.018 * Math.sin(Date.now() / 4000),
    25.11 + 0.024 * Math.cos(Date.now() / 6000),
  ],
  sweep: async (c, s, h, load) => {
    await new Promise((r) => setTimeout(r, 240));
    return simulate(c, s, h, 101, load);
  },
};
const real = {
  temp: () => [
    Date.now() - ts < 3500 ? sample : null,
    Date.now() - tr < 3500 ? board : null,
  ],
  sweep: async (c, s) => {
    let range = Math.round(c - s) + " " + Math.round(c + s) + " 101",
      a = [];
    try {
      a = numericLines(await command("scan " + range + " 7")).filter(
        (r) => r.length === 5,
      );
    } catch (e) {
      if (usb !== "Bağlı") throw e;
    }
    if (a.length !== 101) {
      await command("sweep " + range);
      let f = numericLines(await command("frequencies")).filter(
          (r) => r.length === 1,
        ),
        s1 = numericLines(await command("data 0")).filter(
          (r) => r.length === 2,
        ),
        s2 = numericLines(await command("data 1")).filter(
          (r) => r.length === 2,
        );
      if ([f, s1, s2].some((rows) => rows.length !== 101))
        throw Error("Eksik NanoVNA yanıtı.");
      a = f.map((r, i) => [r[0], ...s1[i], ...s2[i]]);
    }
    if (
      a.some((r, i) => i && r[0] <= a[i - 1][0]) ||
      Math.abs(a[0][0] - (c - s)) > 20 ||
      Math.abs(a[100][0] - (c + s)) > 20
    )
      throw Error("Frekans dizisi doğrulanamadı.");
    return a;
  },
};
const hybrid = { temp: real.temp, sweep: mock.sweep };
const repo = () =>
  cfg.source === "Demo" ? mock : cfg.source === "BLE test" ? hybrid : real;
let latestPair = null,
  recording = null,
  pairedSample = 0,
  pairedBoard = 0,
  sampleTest = false,
  boardTest = false;
function collectPair() {
  if (ts <= pairedSample || tr <= pairedBoard || Math.abs(ts - tr) > 600)
    return;
  pairedSample = ts;
  pairedBoard = tr;
  if (![sample, board].every(Number.isFinite) || sampleTest !== boardTest) {
    latestPair = null;
    return;
  }
  latestPair = {
    time: Math.max(ts, tr),
    values: [sample, board],
    test: sampleTest,
  };
  if (recording) recording.push(latestPair);
}
function freshPair() {
  return (
    ble === "Bağlı" &&
    latestPair &&
    Date.now() - latestPair.time < 3500 &&
    real.temp().every(Number.isFinite)
  );
}
function sourceLabel() {
  if (cfg.source === "Demo") return "Demo";
  if (cfg.source === "BLE test")
    return latestPair?.test ? "Demo RF + test NTC" : "Demo RF + BLE";
  return latestPair?.test ? "USB + test NTC" : "Donanım";
}
function combinedStatus() {
  if (cfg.source === "Demo") return "Simülasyon · RF ve iki NTC";
  if (!freshPair()) return "İki geçerli NTC paketi bekleniyor";
  if (cfg.source === "Donanım" && usb !== "Bağlı")
    return "NTC hazır · NanoVNA-H bekleniyor";
  return sourceLabel() + " · iki NTC hazır";
}
function badges() {
  return (
    '<div class="badges"><span>' +
    cfg.source +
    "</span><span>USB · " +
    esc(usb) +
    "</span><span>BLE · " +
    esc(ble) +
    "</span></div>"
  );
}
function profilePicker() {
  return (
    select("Aktif profil", "profile", profiles, cfg.profile) +
    btn("Profil ekle", "addProfile()")
  );
}
function addProfile() {
  const p = prompt("Profil adı")?.trim();
  if (!p) return;
  if (!profiles.includes(p)) profiles.push(p);
  localStorage.profiles = JSON.stringify(profiles);
  settings("profile", p);
}
function listHtml(items) {
  return (
    items
      .map((r) =>
        btn(
          esc(r.tag || r.kind) +
            " · " +
            fmt(r.fr / 1e6, 5) +
            " MHz<br><small>" +
            esc(r.source) +
            " · " +
            new Date(r.time).toLocaleString("tr-TR") +
            "</small>",
          "openRecord(decodeURIComponent('" + encodeURIComponent(r.id) + "'))",
          "wide",
        ),
      )
      .join("") || '<p class="muted">Henüz ölçüm yok.</p>'
  );
}
function openRecord(id) {
  current = read(id);
  hindex = 0;
  page = "result";
  render();
}
function labSettings() {
  return (
    "<h2>Tarama ayarları</h2>" +
    select("Topoloji", "top", ["S11", "S21"], cfg.top) +
    "<small>S11 için tek port yansıma, S21 için seri iletim düzeneğini kullanın.</small>" +
    select(
      "Dar tarama yarı aralığı (Hz)",
      "span",
      [20000, 30000, 50000],
      cfg.span,
    ) +
    "<fieldset><legend>Harmonikler</legend>" +
    [1, 3, 5, 7, 9]
      .map(
        (h) =>
          '<label><input type="checkbox" onchange="harmonic(' +
          h +
          ',this)" ' +
          (cfg.hs.includes(h) ? "checked" : "") +
          "> " +
          h * 10 +
          " MHz · " +
          (h < 5 ? "Birincil" : h === 5 ? "İkincil" : "Deneysel") +
          "</label>",
      )
      .join("") +
    "</fieldset>"
  );
}
function harmonic(h, box) {
  if (!box.checked && cfg.hs.length === 1) {
    box.checked = true;
    return;
  }
  cfg.hs = box.checked
    ? [...cfg.hs, h].sort((a, b) => a - b)
    : cfg.hs.filter((x) => x !== h);
  persist();
}
function thermal() {
  const [n, r] = repo().temp();
  return (
    '<div class="grid"><div class="card"><small>Numune · NTC 1</small><b class="metric">' +
    fmt(n) +
    ' °C</b></div><div class="card"><small>RF kartı · NTC 2</small><b class="metric">' +
    fmt(r) +
    " °C</b></div></div>"
  );
}
async function runDemo() {
  if (busy) return;
  const previous = cfg.source,
    scenario = $("quickScenario").value;
  cfg.source = "Demo";
  busy = true;
  step = 4;
  page = "wizard";
  progress = "Saf su referansı";
  window.scrollTo(0, 0);
  render();
  try {
    const ref = await acquire("Saf su", 0);
    ref.scenario = "Su (Bazal)";
    const r = await acquire("Numune", loads[scenario]);
    r.ref = ref.id;
    r.tag = r.scenario = scenario;
    save(ref);
    save(r);
    current = r;
    page = "result";
    hindex = 0;
  } catch (e) {
    page = "home";
    notify(e.message);
  } finally {
    cfg.source = previous;
    busy = false;
    render();
  }
}
function beginWizard() {
  draft = {
    kind: "Numune",
    sample: "Su",
    dil: "1x",
    volume: 75,
    note: "",
    tag: cfg.tag,
    repeat: cfg.repeat,
    checks: [false, false, false],
    scenario: cfg.scenario,
  };
  step = 1;
  page = "wizard";
  render();
}
function wizard() {
  let s =
    "<small>ÖLÇÜM · " +
    step +
    ' / 5</small><progress max="5" value="' +
    step +
    '"></progress><h1>' +
    [
      "Numune bilgisi",
      "Hazırlık kontrolü",
      "Isıl kararlılık",
      "Canlı tarama",
      "Durulama kontrolü",
    ][step - 1] +
    "</h1>";
  if (step === 1)
    return (
      s +
      select(
        "Numune",
        "sampleType",
        ["Su", "Gliserol", "Yapay Tükürük", "Tükürük"],
        draft.sample,
      ) +
      select("Seyreltme", "dil", ["1x", "2x", "4x", "5x"], draft.dil) +
      input(
        "Hacim (µL)",
        "volume",
        draft.volume,
        "number",
        'min="50" max="100"',
      ) +
      input("Not", "notes", draft.note) +
      (cfg.mode === "lab"
        ? input("Deney etiketi", "tag", draft.tag) +
          select("Tekrar", "repeat", [1, 2, 3, 4, 5], draft.repeat)
        : "") +
      (cfg.source !== "Donanım"
        ? select(
            "Simülasyon senaryosu",
            "scenario",
            Object.keys(loads),
            cfg.scenario,
          )
        : "") +
      btn("Devam", "details()", "primary")
    );
  if (step === 2)
    return (
      s +
      [
        "Altın yüzey temiz ve kuru",
        "Numune Ø8 mm havuza pipetlendi",
        "Şeffaf PMMA kapak kapatıldı, kabarcık yok",
      ]
        .map(
          (t, i) =>
            '<label class="card"><input type="checkbox" onchange="draft.checks[' +
            i +
            ']=this.checked" ' +
            (draft.checks[i] ? "checked" : "") +
            "> " +
            t +
            "</label>",
        )
        .join("") +
      btn("Isıl kontrolü başlat", "warmup()", "primary")
    );
  if (step === 3)
    return (
      s +
      '<div id="thermal"></div><div class="card"><small>Numune sıcaklığı · son 15 saniye</small><canvas id="warm"></canvas><b id="stable"></b></div>' +
      btn("Taramaya başla", "startScan(false)", "primary") +
      btn("Atla ve tara", "startScan(true)")
    );
  if (step === 4)
    return (
      s +
      '<div id="thermal"></div><p id="combinedStatus">' +
      combinedStatus() +
      '</p><div class="card"><p id="progress">' +
      esc(progress) +
      '</p><progress id="sweepProgress" value="0" max="100"></progress><canvas id="live"></canvas></div>'
    );
  return (
    s +
    '<div class="card">Havuzu durulayıp kurutun. Saf su referansı kullanıldıysa kontrol için tekrar saf su ekleyin.</div>' +
    btn("Referansa dönüşü ölç", "rinse()", "primary") +
    btn("Kontrolü atla ve sonucu aç", "finish(null)")
  );
}
function details() {
  let v = +$("volume").value;
  if (v < 50 || v > 100) return notify("Hacim 50–100 µL arasında olmalı.");
  Object.assign(draft, {
    sample: $("sampleType").value,
    dil: $("dil").value,
    volume: v,
    note: $("notes").value,
    tag: $("tag")?.value || "",
    repeat: Number($("repeat")?.value || 1),
    scenario: cfg.scenario,
  });
  step++;
  render();
}
function warmup() {
  if (!draft.checks.every(Boolean))
    return notify("Üç hazırlık kontrolünü tamamlayın.");
  temps = [];
  step = 3;
  render();
}
function stable() {
  return (
    temps.length >= 15 &&
    temps.at(-1)[0] - temps[0][0] >= 14900 &&
    temps.every((p) => Number.isFinite(p[1])) &&
    Math.max(...temps.map((p) => p[1])) - Math.min(...temps.map((p) => p[1])) <
      0.1
  );
}
function updateThermal() {
  if ($("combinedStatus")) $("combinedStatus").textContent = combinedStatus();
  if ($("bleTelemetry")) $("bleTelemetry").innerHTML = telemetry();
  if ($("thermal")) $("thermal").innerHTML = thermal();
  if (page === "wizard" && step === 3) {
    const now = Date.now();
    temps = temps.filter((p) => now - p[0] <= 16500);
    temps.push([now, repo().temp()[0]]);
    $("stable").textContent = stable()
      ? "Kararlı · ΔT < 0,1 °C"
      : "15 saniyelik kararlı pencere bekleniyor";
    plot("warm", [temps.filter((p) => Number.isFinite(p[1]))]);
  }
}
setInterval(updateThermal, 1000);
async function acquire(kind, load) {
  if (cfg.source === "Donanım" && usb !== "Bağlı")
    throw Error("Önce NanoVNA USB bağlantısını kurun.");
  const demo = cfg.source === "Demo";
  if (!demo && !freshPair())
    throw Error("BLE bağlantısını ve iki NTC ölçümünü kontrol edin.");
  const stamp = Date.now(),
    curves = [],
    source = sourceLabel();
  const samples = demo ? [{ time: stamp, values: mock.temp() }] : [latestPair];
  if (!demo) recording = samples;
  try {
    if (cfg.source === "Donanım") {
      const reply = await command("recall " + cfg.slot);
      if (/error|invalid|usage|unknown/i.test(reply))
        throw Error("Kalibrasyon slotu yüklenemedi.");
    }
    for (const h of cfg.hs) {
      progress = h * 10 + " MHz · geniş tarama";
      if ($("progress")) $("progress").textContent = progress;
      const startedAt = Date.now();
      let broad = await repo().sweep(h * 1e7, 100000, h, load),
        peak = broad.reduce((a, b) =>
          adm(a, cfg.top)[0] > adm(b, cfg.top)[0] ? a : b,
        );
      progress = h * 10 + " MHz · dar tarama";
      if ($("progress")) $("progress").textContent = progress;
      const raw = await repo().sweep(peak[0], Number(cfg.span), h, load),
        params = fit(raw, cfg.top);
      curves.push({ h, raw, params, startedAt, endedAt: Date.now() });
      if (demo) samples.push({ time: Date.now(), values: mock.temp() });
      if ($("sweepProgress"))
        $("sweepProgress").value = (100 * curves.length) / cfg.hs.length;
      if ($("live")) plot("live", [raw.map((p) => [p[0], adm(p, cfg.top)[0]])]);
    }
    if (!demo) {
      const end = Date.now();
      while (
        Date.now() - end < 3500 &&
        samples.at(-1).time < end &&
        !samples.interrupted
      )
        await new Promise((resolve) => setTimeout(resolve, 100));
      if (
        samples.interrupted ||
        samples.at(-1).time < end ||
        !freshPair() ||
        samples.some(
          (p, i) =>
            p.test !== samples[0].test ||
            (i && p.time - samples[i - 1].time > 3500),
        )
      )
        throw Error(
          "NTC akışı kesildi veya değişti. Bağlantıyı kontrol edip taramayı tekrarlayın.",
        );
    }
  } finally {
    recording = null;
  }
  const mean = (points) =>
    [0, 1].map(
      (i) => points.reduce((sum, p) => sum + p.values[i], 0) / points.length,
    );
  for (const curve of curves) {
    const within = samples.filter(
      (p) => p.time >= curve.startedAt && p.time <= curve.endedAt,
    );
    const before = samples.filter((p) => p.time < curve.startedAt).at(-1);
    const after = samples.find((p) => p.time > curve.endedAt);
    curve.temperature = mean(
      within.length ? within : [before, after].filter(Boolean),
    );
  }
  return {
    id: stamp + "-" + Math.random().toString(36).slice(2, 8),
    time: stamp,
    profile: cfg.profile,
    kind,
    source,
    top: cfg.top,
    slot: cfg.slot,
    scenario: cfg.source === "Donanım" ? null : cfg.scenario,
    curves,
    samples,
    temperature: mean(samples),
  };
}
function referenceKey(r) {
  return JSON.stringify([
    r.profile,
    r.source,
    r.top,
    ["Donanım", "USB + test NTC"].includes(r.source) ? r.slot : null,
  ]);
}
function baseline(r) {
  let id = localStorage.getItem("base:" + referenceKey(r));
  return id ? read(id) : null;
}
function save(r) {
  const { curves, samples, ...summary } = r;
  Tart.save(
    r.id,
    JSON.stringify({
      ...summary,
      fr: curves[0].params.fr,
      gamma: curves[0].params.gamma,
    }),
    JSON.stringify(r),
  );
}
async function referenceScan() {
  if (busy) return;
  busy = true;
  render();
  notify("Referans taraması başladı.");
  try {
    let r = await acquire(refKind, refKind === "Saf su" ? 0 : -1);
    save(r);
    localStorage.setItem("base:" + referenceKey(r), r.id);
    localStorage.setItem("clean:" + referenceKey(r), r.id);
    notify("Referans kaydedildi.");
  } catch (e) {
    notify(e.message);
  } finally {
    busy = false;
    render();
  }
}
async function startScan(skip) {
  if (busy) return;
  if (!skip && !stable())
    return notify("Kararlılık penceresi henüz tamamlanmadı.");
  busy = true;
  step = 4;
  progress = "Başlatılıyor";
  render();
  try {
    let r = await acquire("Numune", loads[cfg.scenario]);
    cfg.tag = draft.tag;
    cfg.repeat = draft.repeat;
    persist();
    Object.assign(r, draft, {
      scenario: r.scenario,
      skipped: skip,
      ref: baseline(r)?.id,
      cleanRef: localStorage.getItem("clean:" + referenceKey(r)),
      tag: draft.tag || r.scenario || draft.sample,
    });
    current = r;
    save(r);
    step = 5;
  } catch (e) {
    notify(e.message);
    step = 3;
  } finally {
    busy = false;
    render();
  }
}
async function rinse() {
  if (busy) return;
  let ref = current.cleanRef && read(current.cleanRef);
  if (!ref) return notify("Bu ölçüm için referans kaydı yok.");
  busy = true;
  render();
  try {
    let r = await acquire("Kontrol", ref.kind === "Saf su" ? 0 : -1);
    const diffs = r.curves
      .map((c) => {
        let b = ref.curves.find((x) => x.h === c.h);
        return b
          ? {
              h: c.h,
              hz: c.params.fr - b.params.fr,
              tolerance: c.params.span / (c.raw.length - 1),
            }
          : null;
      })
      .filter(Boolean);
    if (r.source !== current.source || !diffs.length)
      throw Error("Referans ve kontrol kaynağı uyuşmuyor.");
    finish(diffs);
  } catch (e) {
    notify(e.message);
  } finally {
    busy = false;
    render();
  }
}
function finish(check) {
  current.rinse = check;
  save(current);
  hindex = 0;
  page = "result";
  render();
}
