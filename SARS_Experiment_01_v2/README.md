# SARS — Experiment 01 v2: ratio-based crystal + thermistor system validation

V2 removes all absolute component-volume and component-mass input fields and measurement CSV columns. Select only a glycerin:water ratio; percentage by mass is automatically estimated for the reference viscosity. The fixed 3 mL applied sample remains a protocol parameter in session metadata.

A standalone Windows acquisition application for a 10 MHz QCM experiment. It combines one NanoVNA-H USB S11 sweep with time-associated readings from the ESP32-C3 sample and RF-board NTCs. The firmware is independent of the existing production firmware.

## 1. Contents and setup

- `Experiment_App.py`: desktop application (Python 3.10+, Tkinter, Matplotlib, PySerial, Bleak).
- `Run_Experiment_v2.bat`: double-click after extraction; creates a private virtual environment and installs dependencies on first launch. Installation needs internet and Python installed on Windows.
- `Install_to_Desktop_v2.bat`: optional Windows installer. After extracting the ZIP, double-click this to copy the V2 app folder and make a desktop shortcut. It does not overwrite an existing different V2 folder or your V1 files.
- `firmware/Experiment_No_1.cpp`: complete ESP32-C3 test firmware.
- `firmware/platformio.ini`: same board, dependencies and 9600 baud supplied by Yusuf.

The original Windows repository is not mounted in the build environment. Nothing was written into it. The firmware and BLE format are unchanged from V1, so if the Experiment 01 firmware is already flashed, no re-upload is needed for V2. Copy the firmware into the local `SARS-temperatureReadingAndSending\test\Experiment_No_1.cpp` if you want it archived there. To actually flash it, create a separate PlatformIO project using the supplied ini, and copy the `.cpp` to that project's `src/main.cpp`; or temporarily replace the original active `src/main.cpp` after backing it up. Normally PlatformIO does not build `test` files as ordinary firmware. Keep exactly one active `setup()` and `loop()`.

The pin configuration is explicitly GPIO8=SDA, GPIO9=SCL; ADS1115 address 0x48; A0 sample NTC, A1 RF NTC, A2 3V3. Both fixed resistors are 10 kΩ, both NTCs nominally 10 kΩ B3950. ALERT is not connected. No RF or NanoVNA communication is implemented on the ESP32; the PC talks to it directly.

## 2. Instrument checkout — before a wet experiment

1. Upload the experiment firmware. Open the **ESP32** Serial Monitor at 9600 baud. Confirm the supply reading, distinct A0/A1 raw samples, and plausible temperatures. Warm each insulated thermistor separately; only the corresponding temperature should respond strongly. Close the Serial Monitor if needed.
2. The earlier observed A2=3.108 V and A0=A1=3.066 V trigger the 50 mV divider margin. This is deliberately reported as invalid, not converted to a false temperature. If the circuit still exhibits these voltages, resolve the physical measurement issue with the multimeter before interpreting a temperature-compensated result.
3. Connect NanoVNA-H by USB with a data cable. Find the correct COM port in Windows Device Manager. Disconnect NanoVNA-Saver or any other program holding the same port. Keep the NanoVNA in the normal instrument operating mode, not DFU.
4. Connect the QCM holder/fixture to the calibrated measurement path using your existing one-port arrangement. Calibrate the NanoVNA independently at the chosen reference plane and sweep span (appropriate one-port standards). Use the same fixture, calibration, and measurement settings for the comparison. The app does not perform or verify calibration. Identify the calibration with a label in the app.
5. Start `Run_Experiment_v2.bat`. In REAL mode select the NanoVNA COM port and press **Test USB**. This requests the firmware version from the USB serial shell. Then **Connect BLE** (default advertised name `TART-TEMP`); the app subscribes to the unified characteristic and displays both live temperatures and A0/A1/A2 raw voltages.
6. Test the GUI independently in DEMO mode if desired. Demo outputs are synthetic, stored under a separate `results/DEMO` directory, and must not enter the experimental dataset.

### USB compatibility

The adapter uses the NanoVNA-style text command `scan START_HZ STOP_HZ POINTS 3` (frequency plus S11 real and imaginary), with `ch>` prompt detection. It requires the firmware to expose that shell over USB CDC. The app checks complete point count, frequency order and endpoints; it will report a mismatch rather than interpret partial rows. If Test USB or capture fails, record the device firmware version, COM port and the exact error. The application was not connected to your physical NanoVNA-H in development. See firmware source: https://github.com/hugen79/NanoVNA-H and the command description in NanoVNA-F programming guide (protocol family documentation, not proof of H firmware compatibility): https://www.tinyrfequip.com/media/filer_public/61/09/61091924-ea85-42ef-8153-65ae9e389d0f/nanovna-f_v3_usermanualandprogrammingguide.pdf

## 3. Sample sequence — 3 mL applied per sample

The selected ratio is the nominal volume-part ratio (glycerin : distilled water). Any convenient preparation scale may be used. Prepare sufficient stock and apply a constant 3 mL aliquot of **finished mixture** for each physical measurement. Do not change the applied quantity or crystal wetting geometry between samples. Prefer pure glycerol with known purity. V2 records only the ratio and derived concentrations, not component volumes.

| Mixture | Nominal v/v % | Estimated mass % |
|---|---:|---:|
| 0:10 water reference | 0 | 0.00 |
| 1:9 | 10 | 12.31 |
| 2:8 | 20 | 24.01 |
| 3:7 | 30 | 35.13 |
| 4:6 | 40 | 45.73 |
| 5:5 | 50 | 55.83 |
| 6:4 | 60 | 65.47 |
| 7:3 | 70 | 74.68 |
| 8:2 | 80 | 83.49 |
| 9:1 | 90 | 91.92 |

Suggested first protocol: start with water as a reference; capture three technical repeat sweeps for each sample (the app default, adjustable). First locate the S11 feature with a broad span near 10 MHz, then use a narrower reproducible span that covers the features for all samples. Recalibrate as required and repeat **water** at the final span. Example: 9.95–10.05 MHz with 101 points gives 1 kHz spacing, suitable only as an initial search; this spacing may be much too coarse for small shifts. Narrowing the span improves frequency grid resolution, not necessarily the instrument's underlying accuracy. A minimum at a sweep edge or very shallow S11 trace is flagged, not assumed to be a true resonance.

For every mixture: prepare thoroughly, apply exactly 3 mL of finished sample to the suitable QCM cell, wait for readings to stabilize, select the matching mixture in the app, capture, and rinse/empty according to the actual crystal/holder procedure before the next sample. Avoid contamination and liquid on electronics; keep the RF board dry and electrically isolated from the thermistor circuit as planned. Work with the school/lab supervisor. Repeating water after the more viscous samples can help detect carryover/drift. Three consecutive sweeps are technical repeats, not three independently prepared samples; make independent preparations if you need sample reproducibility statistics.

## 4. Reference viscosity and interpretation

The requested KasperCalc calculator uses **mass percent** rather than volume percent. The app calculates an estimated mass fraction from the volume-part ratio alone, using approximate pure-liquid densities near 25 °C (glycerol 1.26 g/mL and water 0.997 g/mL). For ratio `G:W`, the estimated mass fraction is `(1.26 × G) / (1.26 × G + 0.997 × W)`. Absolute sample volume cancels; no mass or millilitre input is required. If the starting glycerol is not pure, the calculated mass fraction is not reliable. For precise calibration, independently verify mixture composition using suitable lab measurements.

The reference dynamic viscosity comes from a **local log-bilinear interpolation** of the public Segur & Oberstar viscosity table (GPA Table 17), as tabulated by the provided webpage, using measured sample temperature and mass fraction. The local interpolation covers 0–70 °C and is not a live or guaranteed numerically identical implementation of the site's calculator. It does not extrapolate. Click **Open KasperCalc reference** to enter the displayed mass percentage and sample temperature into the actual calculator and cross-check the result: https://kaspercalc.com/GlycerinViscosity.html

Reference viscosity (mPa·s = cP) is a literature estimate, not the instrument's measured viscosity. The VNA output is the complex S11 response and the frequency grid point with minimum S11 magnitude. Whether that feature represents the crystal's relevant resonance depends on your fixture and calibration. Liquid loading of a QCM can depend on both density and viscosity; this initial comparison is a system-functionality check, not yet a validated absolute viscometer or a medical dehydration test. Reference: Kanazawa & Gordon (1985), https://doi.org/10.1016/S0003-2670(00)82721-X.

## 5. Data files and synchronization

Each new session's results are written immediately to `results/REAL/<session>/` (or `results/DEMO/<session>/`).

- `session.json`: experiment metadata, assumptions and reference method.
- `s11_raw.csv`: all frequency points, raw complex S11 and dB magnitude, mixture and sweep ID.
- `temperature_packets.csv`: packets within 2 seconds of the sweep boundary with host UTC reception time, ESP32 time, sequence, flags, raw ADC counts and temperatures; `used_in_summary` distinguishes the associated packets from other nearby packets.
- `summary.csv`: one row per sweep; timestamps, mixture ratio, derived nominal concentrations, temperature validity, S11 dip, estimated reference viscosity and frequency shift relative to mean water reference for the matching VNA identity, settings and calibration ID.
- `mixture_summary.csv`: grouped replicate counts, mean and standard deviation of trace dip, mean minimum S11, mean shift, and mean paired temperatures and reference viscosity.

The firmware sends a simultaneous logical temperature record (the three ADC channels are actually converted sequentially over roughly tens of milliseconds), once per second. The PC associates packets with the entire sweep window by reception time. If no packet arrived during a short sweep, the closest packet within 2 seconds can be marked `TEMP_NEAR_SWEEP`. It does not fabricate per-frequency-point temperature timestamps. Missing or invalid temperature gives a warning and no viscosity estimate; raw S11 remains available for troubleshooting. Raw data from unsuccessful/partial serial scans is not marked a complete sweep.

Water baseline is the average minimum-S11 frequency of valid water sweeps matching the sweep span, point count, VNA identity and calibration ID. The summary is updated when more water sweeps are added. Keep these measurement configurations constant when comparing results, and inspect raw traces visually. This simple feature picker has no resonance fit or temperature correction model.

### BLE wire protocol (little endian, 18 bytes)

Device name `TART-TEMP`

- Service: `19b10000-e8f2-537e-4f6c-d104768a1214`
- READ/NOTIFY characteristic: `19b10003-e8f2-537e-4f6c-d104768a1214`
- Python `struct` format `<BBHIhhhhh`: version (1), flags (bit 0=sample valid; bit 1=RF valid; bit 2=rail valid), uint16 sequence, uint32 ESP millis, int16 sample centi-°C, int16 RF centi-°C, int16 raw A0, raw A1, raw A2. Missing int16 value is -32768. ADC gain ONE corresponds to 0.000125 V/count.

This deliberately replaces the earlier two-characteristic JSON format for experimental telemetry. 18 bytes fit the default 20-byte notification data capacity, without requiring an increased MTU. A connected PC still must subscribe, which the app does. The original Android application's JSON decoder will not understand this new experiment characteristic; leave production firmware untouched.

## 6. Verification status

Hardware-independent Python self-tests passed for packet decoding, invalid readings, timing association, reference table interpolation, all mixture recipes, S11 parser, water reference, and CSV outputs. Run `python Experiment_App.py --self-test` to repeat. The V2 tests additionally check all ten ratios and verify that measurement CSVs do not contain absolute mass or volume columns while session metadata retains the 3 mL fixed load. The GUI, desktop installation script, ESP32 target build, actual BLE radio and NanoVNA USB were not exercised on this Linux workspace; those require the Windows computer, PlatformIO toolchain and real devices. Use DEMO for the UI smoke test and the instrument checkout above to identify any driver or firmware differences.
