/*
 * TART-TEMP BLE sunucusu. Telefon servis UUID'sini keşfeder ve sıcaklık
 * karakteristiğinde NOTIFY açar. READ son kayıtlı değeri döndürür.
 * Örnek UTF-8 paketi: {"t":24.83,"r":10068,"ok":1}.
 * ok=0 olduğunda t ve r kullanılmaz. Paketin tek bildirimde taşınması
 * için telefonla anlaşılan ATT MTU, paket boyutundan en az 3 bayt büyük olmalı.
 */

#include <NimBLEDevice.h>
#include <cstdio>
#include <string>

namespace {
constexpr char serviceUuid[] = "19b10000-e8f2-537e-4f6c-d104768a1214";
constexpr char characteristicUuid[] = "19b10001-e8f2-537e-4f6c-d104768a1214";
NimBLECharacteristic* characteristic = nullptr;
}

void beginTemperatureBle() {
    NimBLEDevice::init("TART-TEMP");
    NimBLEDevice::setMTU(64);  // Bağlantıda telefonla ayrıca anlaşılır.
    auto* server = NimBLEDevice::createServer();
    server->advertiseOnDisconnect(true);
    auto* service = server->createService(serviceUuid);
    characteristic = service->createCharacteristic(
        characteristicUuid, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);
    characteristic->setValue(std::string("{\"t\":0,\"r\":0,\"ok\":0}"));
    service->start();

    auto* advertising = NimBLEDevice::getAdvertising();
    advertising->addServiceUUID(serviceUuid);
    advertising->setName("TART-TEMP");
    advertising->enableScanResponse(true);
    advertising->start();
}

void publishTemperature(float celsius, float resistanceOhm, bool valid) {
    char json[64];
    std::snprintf(json, sizeof(json), "{\"t\":%.2f,\"r\":%.0f,\"ok\":%d}",
                  valid ? celsius : 0.0f, valid ? resistanceOhm : 0.0f,
                  valid ? 1 : 0);
    characteristic->setValue(std::string(json));
    characteristic->notify();
}
