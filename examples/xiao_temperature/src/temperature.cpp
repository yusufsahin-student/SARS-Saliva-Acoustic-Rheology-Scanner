/*
 * XIAO D4/GPIO6 -> SDA, D5/GPIO7 -> SCL, 3V3 -> VDD.
 * ADS1115 ADDR ve GND -> XIAO GND; I²C adresi 0x48.
 * 3V3 -> Rref -> A0 düğümü -> NTC (10 kΩ, B3950) -> GND.
 * A0 düğümünden GND'ye 100 nF; ADS1115 A1 doğrudan 3V3'e bağlı.
 * A0 ve A1'in oranı besleme değişiminin direnç hesabına etkisini azaltır.
 */

#include <Adafruit_ADS1X15.h>
#include <Arduino.h>
#include <Wire.h>
#include <algorithm>
#include <cmath>

namespace {
struct Temperature {
    float celsius;
    float resistanceOhm;
    bool valid;
};

constexpr uint8_t adsAddress = 0x48;
constexpr float referenceOhm = 10000.0f;  // Ölçülen referans dirençle güncelle.
constexpr float ntcAt25Ohm = 10000.0f;
constexpr float betaKelvin = 3950.0f;
constexpr int sampleCount = 16;
constexpr int trimCount = 2;
Adafruit_ADS1115 ads;

bool readVolts(uint16_t channel, float& volts) {
    ads.startADCReading(channel, false);
    const uint32_t started = millis();

    while (!ads.conversionComplete()) {
        if (millis() - started >= 25) return false;
        delay(1);
    }

    volts = ads.computeVolts(ads.getLastConversionResults());
    return std::isfinite(volts);
}

Temperature toTemperature(float vNtc, float vRail) {
    if (vNtc < 0.05f || vRail - vNtc <= 0.05f) return {};

    const float ohm = referenceOhm * vNtc / (vRail - vNtc);
    const float inverseKelvin = 1.0f / 298.15f + logf(ohm / ntcAt25Ohm) / betaKelvin;
    const float celsius = 1.0f / inverseKelvin - 273.15f;
    return {celsius, ohm, std::isfinite(celsius)};
}
}

bool beginAds() {
    Wire.begin(6, 7);  // XIAO D4/SDA, D5/SCL.
    Wire.setTimeOut(20);
    if (!ads.begin(adsAddress, &Wire)) return false;

    ads.setGain(GAIN_ONE);
    ads.setDataRate(RATE_ADS1115_128SPS);
    return true;
}

bool measureBatch(float& celsius, float& resistanceOhm) {
    Temperature samples[sampleCount];

    for (auto& sample : samples) {
        float vNtc, vRail;
        if (!readVolts(ADS1X15_REG_CONFIG_MUX_SINGLE_0, vNtc) ||
            !readVolts(ADS1X15_REG_CONFIG_MUX_SINGLE_1, vRail)) return false;

        sample = toTemperature(vNtc, vRail);
        if (!sample.valid) return false;
    }

    // Sıcaklık ve direnç aynı örneğe bağlı kalır.
    std::sort(samples, samples + sampleCount, [](const Temperature& a, const Temperature& b) {
        return a.celsius < b.celsius;
    });

    float celsiusSum = 0;
    float ohmSum = 0;
    for (int i = trimCount; i < sampleCount - trimCount; ++i) {
        celsiusSum += samples[i].celsius;
        ohmSum += samples[i].resistanceOhm;
    }
    constexpr int retained = sampleCount - 2 * trimCount;
    celsius = celsiusSum / retained;
    resistanceOhm = ohmSum / retained;
    return true;
}
