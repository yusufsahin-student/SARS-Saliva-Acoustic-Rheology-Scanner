#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_ADS1X15.h>
#include <cmath>

constexpr int SDA_PIN = 8;
constexpr int SCL_PIN = 9;

constexpr uint8_t ADS_ADDRESS = 0x48;

constexpr float REFERENCE_OHM = 10000.0f;
constexpr float NTC_AT_25 = 10000.0f;
constexpr float BETA = 3950.0f;

Adafruit_ADS1115 ads;

bool adcReady = false;

// Read an ADS1115 register through I2C.
bool readRegister(uint8_t reg, uint16_t& value) {
    Wire.beginTransmission(ADS_ADDRESS);
    Wire.write(reg);

    if (Wire.endTransmission(false) != 0) {
        Serial.println("[ERROR] I2C transmission failed.");
        return false;
    }

    if (Wire.requestFrom(ADS_ADDRESS, (uint8_t)2) != 2) {
        Serial.println("[ERROR] I2C read failed.");
        return false;
    }

    uint16_t highByte = Wire.read();
    value = (highByte << 8) | Wire.read();

    return true;
}

// Read an analog channel with a conversion timeout.
bool readADC(uint16_t mux, float& voltage) {
    ads.startADCReading(mux, false);

    uint32_t started = millis();

    delay(9);

    while (millis() - started < 40) {
        uint16_t config;

        if (!readRegister(ADS1X15_REG_POINTER_CONFIG, config)) {
            return false;
        }

        if ((config & ADS1X15_REG_CONFIG_MUX_MASK) != mux) {
            Serial.println("[ERROR] Incorrect ADC channel.");
            return false;
        }

        if (config & ADS1X15_REG_CONFIG_OS_NOTBUSY) {
            uint16_t raw;

            if (!readRegister(ADS1X15_REG_POINTER_CONVERT, raw)) {
                return false;
            }

            voltage = ads.computeVolts((int16_t)raw);
            return true;
        }

        delay(1);
    }

    Serial.println("[ERROR] ADC conversion timeout.");
    return false;
}

// Calculate NTC resistance and temperature.
void processNTC(const char* name, float voltage, float rail) {
    Serial.printf("%s voltage: %.4f V\n", name, voltage);

    if (rail < 2.7f || rail > 3.6f ||
        voltage <= 0.05f || rail - voltage <= 0.05f) {

        Serial.println("[ERROR] Invalid sensor or supply voltage.");
        return;
    }

    float resistance =
        REFERENCE_OHM * voltage / (rail - voltage);

    float inverseKelvin =
        1.0f / 298.15f +
        logf(resistance / NTC_AT_25) / BETA;

    float temperature = 1.0f / inverseKelvin - 273.15f;

    if (!std::isfinite(temperature)) {
        Serial.println("[ERROR] Invalid temperature calculation.");
        return;
    }

    Serial.printf("Resistance: %.2f Ohm\n", resistance);
    Serial.printf("Temperature: %.2f C\n", temperature);

    // Simulate the original Bluetooth payload.
    Serial.printf(
        "JSON: {\"t\":%.2f,\"r\":%.0f,\"ok\":1}\n",
        temperature,
        resistance
    );
}

void setup() {
    Serial.begin(115200);
    delay(2000);

    Serial.println("=== TART SENSOR DIAGNOSTICS ===");

    if (!Wire.begin(SDA_PIN, SCL_PIN, 100000)) {
        Serial.println("[ERROR] I2C initialization failed.");
        return;
    }

    Wire.setTimeOut(20);

    Wire.beginTransmission(ADS_ADDRESS);

    if (Wire.endTransmission() != 0) {
        Serial.println("[ERROR] No device found at 0x48.");
        return;
    }

    if (!ads.begin(ADS_ADDRESS, &Wire)) {
        Serial.println("[ERROR] ADS1115 initialization failed.");
        return;
    }

    ads.setGain(GAIN_ONE);
    ads.setDataRate(RATE_ADS1115_128SPS);

    adcReady = true;

    Serial.println("[OK] ADS1115 connected.");
    Serial.println("[OK] Sensor acquisition started.");
}

void loop() {
    if (!adcReady) {
        Serial.println("[ERROR] ADC unavailable.");
        delay(1000);
        return;
    }

    float rail = 0.0f;
    float ntc1 = 0.0f;
    float ntc2 = 0.0f;

    bool railOK = readADC(
        ADS1X15_REG_CONFIG_MUX_SINGLE_2, rail
    );

    bool ntc1OK = readADC(
        ADS1X15_REG_CONFIG_MUX_SINGLE_0, ntc1
    );

    bool ntc2OK = readADC(
        ADS1X15_REG_CONFIG_MUX_SINGLE_1, ntc2
    );

    Serial.println("\n============================");

    if (railOK) {
        Serial.printf("Supply voltage: %.4f V\n", rail);
    } else {
        Serial.println("[ERROR] A2 reading failed.");
    }

    Serial.println("\nSample NTC (A0)");

    if (ntc1OK && railOK) {
        processNTC("NTC1", ntc1, rail);
    } else {
        Serial.println("[ERROR] NTC1 acquisition unavailable.");
    }

    Serial.println("\nRF Board NTC (A1)");

    if (ntc2OK && railOK) {
        processNTC("NTC2", ntc2, rail);
    } else {
        Serial.println("[ERROR] NTC2 acquisition unavailable.");
    }

    if (ntc1OK && ntc2OK) {
        Serial.printf(
            "\nDifferential voltage: %.5f V\n",
            ntc1 - ntc2
        );
    }

    delay(1000);
}