#include <Arduino.h>
#include "funcs.h"

namespace {
constexpr uint32_t samplePeriodMs = 1000;
uint32_t nextSampleAt;
}

void setup() {
    Serial.begin(9600);
    initializeADC();
    initializeBLE();
    nextSampleAt = millis();
}

void loop() {
    const uint32_t now = millis();
    if (static_cast<int32_t>(now - nextSampleAt) >= 0) {
        nextSampleAt = now + samplePeriodMs;
        readSensorData();
        processSensorData();
        sendSensorData();
    }
    delay(1);
}
