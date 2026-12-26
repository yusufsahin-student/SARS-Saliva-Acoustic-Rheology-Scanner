// SARS Experiment 01 - thermistor transmitter only
// PlatformIO: seeed_xiao_esp32c3, ADS1X15 2.6.2, NimBLE-Arduino 2.6.0
// Replace the active src/main.cpp with this file for the experiment build.
#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_ADS1X15.h>
#include <NimBLEDevice.h>
#include <cmath>
#include <cstdint>

namespace {
constexpr int SDA_PIN=8, SCL_PIN=9;
constexpr uint8_t ADS_ADDRESS=0x48;
constexpr float R_REF=10000.0f, R_25=10000.0f, BETA=3950.0f;
constexpr float MIN_MARGIN_V=0.05f;
constexpr uint32_t SAMPLE_MS=1000, CONVERSION_TIMEOUT_MS=40;
constexpr int16_t INVALID_RAW=INT16_MIN;
constexpr char NAME[]="TART-TEMP";
constexpr char SERVICE[]="19b10000-e8f2-537e-4f6c-d104768a1214";
constexpr char MEASUREMENT[]="19b10003-e8f2-537e-4f6c-d104768a1214";
Adafruit_ADS1115 ads;
NimBLEServer* server=nullptr;
NimBLECharacteristic* characteristic=nullptr;
bool adcReady=false;
uint16_t sequence=0;
uint32_t nextSample=0;

bool readReg(uint8_t reg,uint16_t& value) {
    Wire.beginTransmission(ADS_ADDRESS);
    Wire.write(reg);
    if(Wire.endTransmission(false)!=0 || Wire.requestFrom(ADS_ADDRESS,static_cast<uint8_t>(2))!=2) return false;
    uint16_t hi=Wire.read();
    value=(hi<<8)|Wire.read();
    return true;
}

bool readADC(uint16_t mux,int16_t& raw) {
    raw=INVALID_RAW;
    if(!adcReady) return false;
    ads.startADCReading(mux,false);
    uint32_t start=millis();
    delay(9); // ALERT is intentionally not wired; poll OS over I2C.
    while(millis()-start<CONVERSION_TIMEOUT_MS) {
        uint16_t cfg=0;
        if(!readReg(ADS1X15_REG_POINTER_CONFIG,cfg) || (cfg & ADS1X15_REG_CONFIG_MUX_MASK)!=mux) return false;
        if(cfg & ADS1X15_REG_CONFIG_OS_NOTBUSY) {
            uint16_t word;
            if(!readReg(ADS1X15_REG_POINTER_CONVERT,word)) return false;
            raw=static_cast<int16_t>(word);
            return true;
        }
        delay(1);
    }
    return false;
}

bool toTemperature(int16_t raw,float vRail,int16_t& centi) {
    centi=INVALID_RAW;
    if(raw==INVALID_RAW || !std::isfinite(vRail)|| vRail<2.7f || vRail>3.6f) return false;
    const float v=ads.computeVolts(raw);
    if(v<=MIN_MARGIN_V || vRail-v<=MIN_MARGIN_V) return false;
    const float resistance=R_REF*v/(vRail-v);
    const float t=1.0f/(1.0f/298.15f+logf(resistance/R_25)/BETA)-273.15f;
    if(!std::isfinite(t) || t < -100.0f || t > 200.0f) return false;
    centi=static_cast<int16_t>(lroundf(t*100.0f));
    return true;
}

// 18-byte little-endian packet fits a default 20-byte ATT notification.
// <BBHIhhhhh : version, valid flags, seq, ESP millis, temperatures x100,
// raw A0, raw A1, raw A2. Invalid fields = INT16_MIN.
void put16(uint8_t* p,uint16_t x){p[0]=x&0xff;p[1]=x>>8;}
void put32(uint8_t* p,uint32_t x){for(int i=0;i<4;++i)p[i]=(x>>(8*i))&0xff;}
void sendPacket(uint8_t flags,uint32_t timestamp,int16_t t0,int16_t t1,int16_t a0,int16_t a1,int16_t a2) {
    if(!characteristic) return;
    uint8_t packet[18]={1,flags};
    put16(packet+2,sequence);put32(packet+4,timestamp);
    put16(packet+8,static_cast<uint16_t>(t0));put16(packet+10,static_cast<uint16_t>(t1));
    put16(packet+12,static_cast<uint16_t>(a0));put16(packet+14,static_cast<uint16_t>(a1));
    put16(packet+16,static_cast<uint16_t>(a2));
    characteristic->setValue(packet,sizeof(packet));
    if(server && server->getConnectedCount()>0) {
        if(!characteristic->notify()) Serial.println("[BLE] notify failed or no subscriber");
    }
}

void initializeADC(){
    if(!Wire.begin(SDA_PIN,SCL_PIN,100000)){Serial.println("[ADC] Wire.begin failed");return;}
    Wire.setTimeOut(20);
    adcReady=ads.begin(ADS_ADDRESS,&Wire);
    if(!adcReady){Serial.println("[ADC] ADS1115 missing at 0x48");return;}
    ads.setGain(GAIN_ONE);
    ads.setDataRate(RATE_ADS1115_128SPS);
    Serial.println("[ADC] ready");
}

void initializeBLE(){
    NimBLEDevice::init(NAME);
    server=NimBLEDevice::createServer();
    if(!server){Serial.println("[BLE] server creation failed");return;}
    auto* service=server->createService(SERVICE);
    if(!service){Serial.println("[BLE] service creation failed");return;}
    characteristic=service->createCharacteristic(MEASUREMENT,NIMBLE_PROPERTY::READ|NIMBLE_PROPERTY::NOTIFY);
    if(!characteristic){Serial.println("[BLE] characteristic creation failed");return;}
    sendPacket(0,millis(),INVALID_RAW,INVALID_RAW,INVALID_RAW,INVALID_RAW,INVALID_RAW);
    if(!server->start()){Serial.println("[BLE] start failed");return;}
    server->advertiseOnDisconnect(true);
    auto* advertising=NimBLEDevice::getAdvertising();
    advertising->enableScanResponse(true);
    advertising->setName(NAME);
    advertising->addServiceUUID(SERVICE);
    if(!advertising->start()) Serial.println("[BLE] advertising failed");
    else Serial.println("[BLE] advertising TART-TEMP");
}

void printChannel(const char* label,int16_t raw,int16_t temp,bool valid){
    Serial.print(label);Serial.print(" raw=");Serial.print(raw);
    if(raw!=INVALID_RAW){Serial.print(" V=");Serial.print(ads.computeVolts(raw),4);}
    if(valid){Serial.print(" T=");Serial.print(temp/100.0f,2);Serial.print(" C");}
    else Serial.print(" INVALID (check divider/supply)");
    Serial.println();
}

void measureAndSend(){
    int16_t a0=INVALID_RAW,a1=INVALID_RAW,a2=INVALID_RAW,t0=INVALID_RAW,t1=INVALID_RAW;
    bool r2=readADC(ADS1X15_REG_CONFIG_MUX_SINGLE_2,a2);
    bool r0=readADC(ADS1X15_REG_CONFIG_MUX_SINGLE_0,a0);
    bool r1=readADC(ADS1X15_REG_CONFIG_MUX_SINGLE_1,a1);
    const float rail=r2?ads.computeVolts(a2):NAN;
    bool railOK=r2 && rail>=2.7f && rail<=3.6f;
    bool ok0=railOK && r0 && toTemperature(a0,rail,t0);
    bool ok1=railOK && r1 && toTemperature(a1,rail,t1);
    uint8_t flags=(ok0?1:0)|(ok1?2:0)|(railOK?4:0);
    ++sequence;
    const uint32_t timestamp=millis();
    Serial.printf("\n[Sample %u] ms=%lu rail=%.4f V flags=%u\n",(unsigned)sequence,(unsigned long)timestamp,rail,(unsigned)flags);
    printChannel("A0 sample",a0,t0,ok0);printChannel("A1 RF board",a1,t1,ok1);
    sendPacket(flags,timestamp,t0,t1,a0,a1,a2);
}
}
void setup(){
    Serial.begin(9600);
    delay(400);
    Serial.println("SARS Experiment 01 - thermistor telemetry v1");
    initializeADC();initializeBLE();nextSample=millis();
}
void loop(){
    uint32_t now=millis();
    if(static_cast<int32_t>(now-nextSample)>=0){nextSample=now+SAMPLE_MS;measureAndSend();}
    delay(1);
}
