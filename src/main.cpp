#include <WiFi.h>
#include <Firebase_ESP_Client.h>
#include <time.h>

// Ganti dengan WiFi kamu
#define WIFI_SSID "EMI"
#define WIFI_PASSWORD "abcdefgh"

// Ganti dengan URL dan database secret milik kamu
#define DATABASE_URL "https://projectiot-c9ae8-default-rtdb.asia-southeast1.firebasedatabase.app/"
#define DATABASE_SECRET "twmQsEeFyXeRd7tEKc34qIX4ms3H5n8tlnyMNkSG"

// Konfigurasi timeout WiFi
#define WIFI_TIMEOUT_MS 10000 // 10 detik timeout
#define WIFI_RECOVER_TIME_MS 3000 // waktu tunggu sebelum mencoba koneksi ulang

// Konfigurasi NTP
#define NTP_SERVER "pool.ntp.org"
#define GMT_OFFSET_SEC 25200  // GMT+7 (7 * 60 * 60)
#define DAYLIGHT_OFFSET_SEC 0

// Konfigurasi interval ping
#define PING_INTERVAL 5000 // 5 detik

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

#define PIR_PIN 4
#define LED_PIN 23

bool isAutoMode = true;
bool lastMotionState = false;
unsigned long lastPingTime = 0;
int lastLampState = 0;

// Fungsi untuk mendapatkan timestamp
unsigned long getTime() {
  time_t now;
  struct tm timeinfo;
  if (!getLocalTime(&timeinfo)) {
    Serial.println("getTime(): Gagal mendapatkan waktu lokal.");
    // Mengembalikan 0 untuk menunjukkan waktu lokal tidak valid. 
    // Kita akan menanganinya di logActivity.
    return 0; 
  }
  time(&now);
  return now * 1000; // Konversi ke milidetik untuk kompatibilitas JavaScript
}

// Fungsi untuk mencatat aktivitas (modified)
void logActivity(const char* activity) {
  if (Firebase.ready()) {
    FirebaseJson json;
    unsigned long localTimestamp = getTime(); // Dapatkan timestamp lokal

    if (localTimestamp == 0) {
      // Jika waktu lokal tidak valid (0), gunakan timestamp server Firebase
      json.set("timestamp", (long)Firebase.ServerValue::timestamp());
      Serial.println("logActivity(): Menggunakan timestamp server untuk aktivitas.");
    } else {
      json.set("timestamp", localTimestamp);
    }
    
    json.set("activity", activity);
    
    String path = "/history"; // Gunakan path induk untuk pushJSON
    if (Firebase.RTDB.pushJSON(&fbdo, path.c_str(), &json)) { // Gunakan pushJSON untuk kunci unik
      Serial.println("Aktivitas tercatat: " + String(activity));
    } else {
      Serial.println("Gagal mencatat aktivitas: " + fbdo.errorReason());
    }
  }
}

// Fungsi untuk koneksi WiFi dengan timeout
bool connectWiFi() {
  Serial.println("Menghubungkan ke WiFi...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  
  unsigned long startAttemptTime = millis();

  while (WiFi.status() != WL_CONNECTED && 
         millis() - startAttemptTime < WIFI_TIMEOUT_MS) {
    Serial.print(".");
    delay(100);
  }
  
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("\nGagal terhubung ke WiFi!");
    return false;
  }

  Serial.println("\nWiFi Terhubung!");
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());
  Serial.print("Signal Strength (RSSI): ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");
  return true;
}

// Fungsi untuk update status perangkat
void updateDeviceStatus() {
  if (Firebase.ready() && millis() - lastPingTime >= PING_INTERVAL) {
    unsigned long timestamp = getTime();
    
    // Update lastPing dengan timestamp server
    if (Firebase.RTDB.setTimestamp(&fbdo, "/device/lastPing")) {
      lastPingTime = millis();
      Serial.println("Status perangkat diperbarui");
    } else {
      Serial.println("Gagal memperbarui status perangkat: " + fbdo.errorReason());
    }
    
    // Update status koneksi WiFi
    FirebaseJson statusJson;
    statusJson.set("rssi", WiFi.RSSI());
    statusJson.set("ip", WiFi.localIP().toString());
    statusJson.set("uptime", millis() / 1000); // dalam detik
    
    if (Firebase.RTDB.setJSON(&fbdo, "/device/status", &statusJson)) {
      Serial.println("Info perangkat diperbarui");
    } else {
      Serial.println("Gagal memperbarui info perangkat: " + fbdo.errorReason());
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIR_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW); // Pastikan lampu mati di awal

  // Coba koneksi WiFi
  while (!connectWiFi()) {
    Serial.println("Mencoba koneksi ulang dalam " + String(WIFI_RECOVER_TIME_MS/1000) + " detik...");
    delay(WIFI_RECOVER_TIME_MS);
  }

  // Konfigurasi waktu NTP
  configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET_SEC, NTP_SERVER);

  // Tunggu hingga waktu NTP berhasil disinkronkan
  Serial.print("Menunggu sinkronisasi waktu NTP");
  time_t now = time(nullptr);
  int i = 0;
  while (now < 24 * 3600 && i < 20) { // Tunggu hingga 10 detik (20 * 500ms) untuk sinkronisasi waktu
    delay(500);
    Serial.print(".");
    now = time(nullptr);
    i++;
  }
  Serial.println("");
  if (now < 24 * 3600) {
    Serial.println("Gagal mendapatkan waktu NTP yang valid setelah menunggu. Periksa koneksi atau NTP server.");
  } else {
    Serial.println("Waktu NTP berhasil disinkronkan.");
  }

  // Konfigurasi Firebase
  config.database_url = DATABASE_URL;
  config.signer.tokens.legacy_token = DATABASE_SECRET;

  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);

  // Set mode awal ke auto
  if (Firebase.RTDB.setString(&fbdo, "/lamp/mode", "auto")) {
    Serial.println("Mode awal berhasil diset ke auto");
    logActivity("Sistem dimulai dalam mode otomatis");
  } else {
    Serial.println("Gagal set mode awal: " + fbdo.errorReason());
  }

  // Set state awal ke off
  if (Firebase.RTDB.setInt(&fbdo, "/lamp/state", 0)) {
    Serial.println("State awal berhasil diset ke off");
  } else {
    Serial.println("Gagal set state awal: " + fbdo.errorReason());
  }
  
  // Update status perangkat pertama kali
  updateDeviceStatus();
  
  Serial.println("Kalibrasi sensor PIR selama 30 detik...");
  delay(30000);
  logActivity("Sensor PIR selesai dikalibrasi");
}

void loop() {
  // Cek status WiFi
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Koneksi WiFi terputus!");
    if (!connectWiFi()) {
      Serial.println("Gagal reconnect, restart ESP32...");
      ESP.restart();
      return;
    }
  }

  // Update status perangkat
  updateDeviceStatus();

  // Baca mode dari Firebase
  if (Firebase.RTDB.getString(&fbdo, "/lamp/mode")) {
    bool wasAutoMode = isAutoMode;
    isAutoMode = fbdo.stringData() == "auto";
    
    if (wasAutoMode != isAutoMode) {
      logActivity(isAutoMode ? "Beralih ke mode otomatis" : "Beralih ke mode manual");
    }
  } else {
    Serial.println("Gagal membaca mode: " + fbdo.errorReason());
  }

  if (isAutoMode) {
    // Mode Otomatis
    int gerakan = digitalRead(PIR_PIN);
    if (gerakan != lastMotionState) {
      lastMotionState = gerakan;
      digitalWrite(LED_PIN, gerakan);
      
      if (Firebase.RTDB.setInt(&fbdo, "/sensor/gerakan", gerakan)) {
        Serial.print("Mode Auto - Gerakan: ");
        Serial.println(gerakan == HIGH ? "Terdeteksi" : "Tidak Terdeteksi");
        logActivity(gerakan == HIGH ? "Gerakan terdeteksi - Lampu menyala" : "Tidak ada gerakan - Lampu mati");
      } else {
        Serial.println("Gagal update status gerakan: " + fbdo.errorReason());
      }
      
      if (Firebase.RTDB.setInt(&fbdo, "/lamp/state", gerakan)) {
        Serial.print("Status lampu: ");
        Serial.println(gerakan == HIGH ? "ON" : "OFF");
        lastLampState = gerakan;
      } else {
        Serial.println("Gagal update status lampu: " + fbdo.errorReason());
      }
    }
  } else {
    // Mode Manual
    if (Firebase.RTDB.getInt(&fbdo, "/lamp/state")) {
      int lampState = fbdo.intData();
      
      if (lastLampState != lampState) {
        digitalWrite(LED_PIN, lampState);
        lastLampState = lampState;
        
        Serial.print("Mode Manual - Lampu: ");
        Serial.println(lampState == 1 ? "ON" : "OFF");
        logActivity(lampState == 1 ? "Lampu dinyalakan manual" : "Lampu dimatikan manual");
      }
    } else {
      Serial.println("Gagal membaca status lampu: " + fbdo.errorReason());
    }
  }

  delay(100);
} 