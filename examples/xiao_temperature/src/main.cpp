/*
 * TART sıcaklık örneği. Bu klasördeki üç .cpp dosyasını birlikte derle.
 * PlatformIO: espressif32@6.13.0, board = seeed_xiao_esp32c3, framework = arduino.
 * lib_deps: adafruit/Adafruit ADS1X15@2.6.2 ve h2zero/NimBLE-Arduino@2.3.7.
 * Seri monitör: 115200 baud. Ölçüm sonucu TART-TEMP üzerinden BLE ile gider.
 */

#include <Arduino.h>

// Örneğin üç kaynak dosyası arasındaki fonksiyon sözleşmesi.
bool beginAds();
bool measureBatch(float& celsius, float& resistanceOhm);
void beginTemperatureBle();
void publishTemperature(float celsius, float resistanceOhm, bool valid);

namespace {
constexpr uint32_t periodMs = 500;
uint32_t cycleStartedAt = 0;
bool adcReady = false;
bool batchReady = false;
bool measurementValid = false;
float temperatureC = 0;
float resistanceOhm = 0;
}

void setup() {
    Serial.begin(115200);
    adcReady = beginAds();
    beginTemperatureBle();
    cycleStartedAt = millis();
}

void loop() {
    if (!batchReady) {
        // Bir grup 16 A0/A1 çifti alır. ADC dönüşümleri zaman aşımlıdır.
        measurementValid = adcReady && measureBatch(temperatureC, resistanceOhm);
        batchReady = true;
    }

    const uint32_t now = millis();
    if (now - cycleStartedAt >= periodMs) {
        publishTemperature(temperatureC, resistanceOhm, measurementValid);
        cycleStartedAt = now;
        batchReady = false;
    }
    delay(1);
}
