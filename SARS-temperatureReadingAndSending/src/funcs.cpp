#include "funcs.h"

#include <Adafruit_ADS1X15.h>
#include <Arduino.h>
#include <NimBLEDevice.h>
#include <Wire.h>
#include <cmath>
#include <cstdio>

namespace {
constexpr int READY_PIN = 3;
constexpr uint8_t adsAddress = 0x48;
constexpr uint32_t conversionTimeoutMs = 30;
constexpr uint32_t pollAfterMs = 9;  // One conversion at 128 SPS, rounded up.
constexpr float referenceOhm = 10000.0f;
constexpr float ntcAt25Ohm = 10000.0f;
constexpr float betaKelvin = 3950.0f;
constexpr float dividerMarginVolts = 0.05f;

// TART-RF V1: 3V3 -> 10 kΩ -> AIN0/AIN1 -> NTC -> GND.
// AIN2 measures the same 3V3 rail that supplies both dividers.
constexpr uint16_t railMux = ADS1X15_REG_CONFIG_MUX_SINGLE_2;
constexpr char serviceUuid[] = "19b10000-e8f2-537e-4f6c-d104768a1214";
constexpr char invalidPayload[] = "{\"t\":0,\"r\":0,\"ok\":0}";

struct TemperatureChannel {
    uint16_t mux;
    const char* uuid;
    NimBLECharacteristic* characteristic;
    int16_t raw;
    bool readOk;
    float celsius;
    float resistanceOhm;
    bool valid;
};

TemperatureChannel channels[] = {
    {ADS1X15_REG_CONFIG_MUX_SINGLE_0, "19b10001-e8f2-537e-4f6c-d104768a1214",
     nullptr, 0, false, 0.0f, 0.0f, false},  // Sample NTC
    {ADS1X15_REG_CONFIG_MUX_SINGLE_1, "19b10002-e8f2-537e-4f6c-d104768a1214",
     nullptr, 0, false, 0.0f, 0.0f, false},  // RF board NTC
};

Adafruit_ADS1115 ads;
NimBLEServer* bleServer = nullptr;
#ifndef TART_NTC_TEST
bool adcReady = false;
#endif
bool railReadOk = false;
int16_t rawRail = 0;

#ifdef TART_NTC_TEST
// Generate ideal ADC counts for the same 10 kOhm divider used on the board.
int16_t simulatedCounts(float celsius) {
    const float ohms = ntcAt25Ohm * std::exp(betaKelvin *
        (1.0f / (celsius + 273.15f) - 1.0f / 298.15f));
    return static_cast<int16_t>(std::lround(rawRail * ohms / (referenceOhm + ohms)));
}
#else
// Check the I2C status so an ADC bus error cannot be treated as a sample.
bool readAdcRegister(uint8_t address, uint16_t& value) {
    Wire.beginTransmission(adsAddress);
    Wire.write(address);
    if (Wire.endTransmission(false) != 0 ||
        Wire.requestFrom(adsAddress, static_cast<uint8_t>(2)) != 2) {
        return false;
    }

    const uint16_t highByte = Wire.read();
    value = (highByte << 8) | Wire.read();
    return true;
}

bool readAdc(uint16_t mux, int16_t& sample) {
    ads.startADCReading(mux, false);
    const uint32_t started = millis();

    while (millis() - started < conversionTimeoutMs) {
        // ALERT/RDY is active low. Poll over I2C as well if GPIO3 is unwired.
        if (digitalRead(READY_PIN) == LOW || millis() - started >= pollAfterMs) {
            uint16_t config;
            if (!readAdcRegister(ADS1X15_REG_POINTER_CONFIG, config) ||
                (config & ADS1X15_REG_CONFIG_MUX_MASK) != mux) {
                return false;
            }
            if (config & ADS1X15_REG_CONFIG_OS_NOTBUSY) {
                uint16_t raw;
                if (!readAdcRegister(ADS1X15_REG_POINTER_CONVERT, raw)) {
                    return false;
                }
                sample = static_cast<int16_t>(raw);
                return true;
            }
        }
        delay(1);
    }
    return false;
}
#endif
}

void initializeADC() {
#ifdef TART_NTC_TEST
    ads.setGain(GAIN_ONE);
    Serial.println("[TEST] Simulated ADS1115 and dual NTC inputs");
#else
    pinMode(READY_PIN, INPUT_PULLUP);
    if (!Wire.begin(SDA, SCL)) {
        Serial.println("Failed to initialize I2C.");
        return;
    }
    Wire.setTimeOut(20);
    adcReady = ads.begin(adsAddress, &Wire);
    if (!adcReady) {
        Serial.println("Failed to initialize ADS.");
        return;
    }

    ads.setGain(GAIN_ONE);  // ±4.096 V full scale for the 3.3 V rail.
    ads.setDataRate(RATE_ADS1115_128SPS);
#endif
}

void initializeBLE() {
    constexpr char deviceName[] = "TARTads";
    if (!NimBLEDevice::init(deviceName)) {
        Serial.println("Failed to initialize BLE.");
        return;
    }

    NimBLEDevice::setMTU(64);
    auto* server = NimBLEDevice::createServer();
    auto* service = server->createService(serviceUuid);
    for (auto& channel : channels) {
        channel.characteristic = service->createCharacteristic(
            channel.uuid, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
        channel.characteristic->setValue(invalidPayload);
    }
    if (!server->start()) {
        Serial.println("Failed to start BLE server.");
        return;
    }
    bleServer = server;
    bleServer->advertiseOnDisconnect(true);

    auto* advertising = NimBLEDevice::getAdvertising();
    // Keep the name visible to passive scanners. Flags + UUID + name = 30 bytes.
    advertising->enableScanResponse(false);
    if (!advertising->addServiceUUID(serviceUuid) || !advertising->setName(deviceName)) {
        Serial.println("[BLE] Cannot fit service UUID and name in advertising packet.");
        return;
    }
    if (!advertising->start()) {
        Serial.println("Failed to start BLE advertising.");
        return;
    }
    Serial.printf("[BLE] Advertising %s, service %s\n", deviceName, serviceUuid);
}

void readSensorData() {
#ifdef TART_NTC_TEST
    rawRail = 26400;  // 3.300 V at 125 uV/count
    railReadOk = true;
    const float seconds = (millis() % 120000UL) / 1000.0f;
    channels[0].raw = simulatedCounts(25.0f + 0.03f * std::sin(seconds * 0.21f));
    channels[1].raw = simulatedCounts(27.0f + 0.12f * std::sin(seconds * 0.16f));
    for (auto& channel : channels) channel.readOk = true;
#else
    railReadOk = adcReady && readAdc(railMux, rawRail);
    for (auto& channel : channels) {
        channel.readOk = adcReady && readAdc(channel.mux, channel.raw);
    }
#endif
}

void processSensorData() {
    const float railVolts = ads.computeVolts(rawRail);
    const bool railValid = railReadOk && railVolts >= 2.7f && railVolts <= 3.6f;
    for (auto& channel : channels) {
        channel.valid = false;
        const float ntcVolts = ads.computeVolts(channel.raw);
        if (!railValid || !channel.readOk || ntcVolts <= dividerMarginVolts ||
            railVolts - ntcVolts <= dividerMarginVolts) {
            continue;
        }

        channel.resistanceOhm = referenceOhm * ntcVolts / (railVolts - ntcVolts);
        const float inverseKelvin = 1.0f / 298.15f +
            std::log(channel.resistanceOhm / ntcAt25Ohm) / betaKelvin;
        channel.celsius = 1.0f / inverseKelvin - 273.15f;
        channel.valid = std::isfinite(channel.celsius);
#ifdef TART_NTC_TEST
        Serial.printf("[TEST] NTC%d raw=%d T=%.2f C R=%.0f ohm\n",
                      &channel == &channels[0] ? 1 : 2, channel.raw,
                      channel.celsius, channel.resistanceOhm);
#endif
    }

    if (channels[0].readOk && channels[1].readOk) {
        const int difference = channels[0].raw - channels[1].raw;
        const float differenceVolts =
            ads.computeVolts(channels[0].raw) - ads.computeVolts(channels[1].raw);
        Serial.print("Differential: ");
        Serial.print(difference);
        Serial.print("(");
        Serial.print(differenceVolts);
        Serial.println("V)");
    }
}

void sendSensorData() {
    if (!bleServer) {
        return;
    }

    const bool connected = bleServer->getConnectedCount() > 0;
    static uint32_t lastReport = 0;
    if (millis() - lastReport >= 5000) {
        lastReport = millis();
        Serial.printf("[BLE] TARTads | connected=%d | advertising=%d\n",
                      connected, NimBLEDevice::getAdvertising()->isAdvertising());
    }

    for (const auto& channel : channels) {
        char payload[48];
        if (channel.valid) {
#ifdef TART_NTC_TEST
            constexpr char format[] = "{\"t\":%.2f,\"r\":%.0f,\"ok\":1,\"test\":1}";
#else
            constexpr char format[] = "{\"t\":%.2f,\"r\":%.0f,\"ok\":1}";
#endif
            std::snprintf(payload, sizeof(payload), format,
                          channel.celsius, channel.resistanceOhm);
            channel.characteristic->setValue(payload);
        } else {
            channel.characteristic->setValue(invalidPayload);
        }

        // Clients negotiate the ATT MTU and subscribe to each characteristic.
        if (connected) {
            channel.characteristic->notify();
        }
    }
}
