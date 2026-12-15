document.addEventListener("DOMContentLoaded", () => {
    // ==========================================
    // KONFIGURASI MQTT (Samakan dengan ESP32)
    // ==========================================
    const MQTT_BROKER_WSS = "wss://broker.hivemq.com:8884/mqtt";
    const TOPIC_PREFIX = "rumah-esp32-unik-anda"; // Ganti sesuai topik unik ESP32
    const TOPIC_TELEMETRY = `${TOPIC_PREFIX}/sensor/telemetry`;
    const lampCmdTopic = (id) => `${TOPIC_PREFIX}/lampu${id}/cmd`;

    // Jika belum menerima telemetri ESP32 selama 12 detik, pakai simulasi lokal sementara
    const ENABLE_SIMULATION_FALLBACK = true;
    const TELEMETRY_TIMEOUT_MS = 12000;

    // Elemen DOM
    const dotEl = document.getElementById("connection-dot");
    const connTextEl = document.getElementById("connection-text");
    const btnReconnectEl = document.getElementById("btn-reconnect");
    const tempValueEl = document.getElementById("temp-value");
    const tempBarEl = document.getElementById("temp-bar");
    const humValueEl = document.getElementById("hum-value");
    const humBarEl = document.getElementById("hum-bar");
    const logOutputEl = document.getElementById("log-output");

    let mqttClient = null;
    let lastLiveTelemetryAt = 0;
    let simTemp = 26.4;
    let simHum = 62;

    function writeLog(message) {
        const now = new Date().toLocaleTimeString("id-ID", { hour12: false });
        logOutputEl.textContent = `[${now}] ${message}`;
    }

    function setConnectionStatus(state, label) {
        dotEl.classList.remove("active");
        if (state === "connected") {
            dotEl.classList.add("active");
        }
        connTextEl.textContent = label;
    }

    // Update tampilan UI lampu (tanpa memicu event change ulang)
    function setLampUI(lampId, isOn) {
        const toggleEl = document.getElementById(`toggle-lamp-${lampId}`);
        const cardEl = document.getElementById(`card-lamp-${lampId}`);
        const stateEl = document.getElementById(`state-lamp-${lampId}`);

        if (!toggleEl || !cardEl || !stateEl) return;

        toggleEl.checked = Boolean(isOn);
        if (isOn) {
            cardEl.classList.add("is-on");
            stateEl.textContent = "ON";
        } else {
            cardEl.classList.remove("is-on");
            stateEl.textContent = "OFF";
        }
    }

    function updateSensorUI(temperature, humidity) {
        if (typeof temperature === "number" && !Number.isNaN(temperature)) {
            tempValueEl.textContent = temperature.toFixed(1);
            const tempPercent = ((temperature - 15) / (45 - 15)) * 100;
            tempBarEl.style.width = `${Math.min(100, Math.max(0, tempPercent))}%`;
        }

        if (typeof humidity === "number" && !Number.isNaN(humidity)) {
            humValueEl.textContent = Math.round(humidity);
            humBarEl.style.width = `${Math.min(100, Math.max(0, humidity))}%`;
        }
    }

    // Publish perintah ON / OFF ke topik ESP32
    function sendLampCommand(lampId, isOn) {
        const payload = isOn ? "ON" : "OFF";
        const topic = lampCmdTopic(lampId);

        if (mqttClient && mqttClient.connected) {
            mqttClient.publish(topic, payload, { qos: 0, retain: false }, (err) => {
                if (err) {
                    writeLog(`ERR -> Gagal publish ke ${topic}`);
                } else {
                    writeLog(`PUB [${topic}] -> ${payload}`);
                }
            });
        } else {
            writeLog(`OFFLINE -> Perintah ${payload} untuk Lampu ${lampId} belum terkirim (MQTT terputus)`);
        }
    }

    // Pasang listener pada 3 sakelar lampu
    const switches = document.querySelectorAll('.tactile-switch input[type="checkbox"]');
    switches.forEach((toggle) => {
        toggle.addEventListener("change", (e) => {
            const lampId = Number(e.target.getAttribute("data-lamp"));
            const isOn = e.target.checked;
            setLampUI(lampId, isOn);
            sendLampCommand(lampId, isOn);
        });
    });

    // Koneksi ke MQTT Broker via WebSocket
    function connectMQTT() {
        if (typeof mqtt === "undefined") {
            setConnectionStatus("error", "NO MQTT LIB");
            writeLog("ERR -> Pustaka mqtt.js tidak termuat. Cek koneksi internet.");
            return;
        }

        if (mqttClient) {
            mqttClient.end(true);
        }

        const clientId = `WebDash_${Math.random().toString(16).substring(2, 8)}`;
        setConnectionStatus("connecting", "CONNECTING...");
        writeLog(`Menghubungkan ke ${MQTT_BROKER_WSS}...`);

        mqttClient = mqtt.connect(MQTT_BROKER_WSS, {
            clientId,
            clean: true,
            connectTimeout: 5000,
            reconnectPeriod: 4000
        });

        mqttClient.on("connect", () => {
            setConnectionStatus("connected", "MQTT LIVE");
            writeLog(`Terhubung ke broker. Subscribe: ${TOPIC_TELEMETRY}`);
            mqttClient.subscribe(TOPIC_TELEMETRY, { qos: 0 }, (err) => {
                if (err) {
                    writeLog(`ERR -> Gagal subscribe ${TOPIC_TELEMETRY}`);
                }
            });
        });

        mqttClient.on("message", (topic, messageBuffer) => {
            if (topic !== TOPIC_TELEMETRY) return;

            const rawText = messageBuffer.toString();
            try {
                const data = JSON.parse(rawText);
                lastLiveTelemetryAt = Date.now();
                setConnectionStatus("connected", "ESP32 LIVE");

                updateSensorUI(Number(data.temperature), Number(data.humidity));

                // Sinkronkan status lampu 1, 2, 3 dari telemetri ESP32
                if (data.lamp1 !== undefined) setLampUI(1, Number(data.lamp1) === 1);
                if (data.lamp2 !== undefined) setLampUI(2, Number(data.lamp2) === 1);
                if (data.lamp3 !== undefined) setLampUI(3, Number(data.lamp3) === 1);

                writeLog(`RX <- T:${Number(data.temperature).toFixed(1)}°C H:${Math.round(data.humidity)}% [L1:${data.lamp1} L2:${data.lamp2} L3:${data.lamp3}]`);
            } catch (err) {
                writeLog(`WARN -> Payload JSON tidak valid: ${rawText}`);
            }
        });

        mqttClient.on("reconnect", () => {
            setConnectionStatus("connecting", "RECONNECTING");
            writeLog("Mencoba menyambung ulang ke broker MQTT...");
        });

        mqttClient.on("offline", () => {
            setConnectionStatus("offline", "MQTT OFFLINE");
        });

        mqttClient.on("error", (err) => {
            setConnectionStatus("error", "MQTT ERROR");
            writeLog(`ERR -> ${err.message}`);
        });
    }

    btnReconnectEl.addEventListener("click", () => {
        connectMQTT();
    });

    // Fallback simulasi jika ESP32 belum mengirim data
    setInterval(() => {
        if (!ENABLE_SIMULATION_FALLBACK) return;
        const isLive = Date.now() - lastLiveTelemetryAt < TELEMETRY_TIMEOUT_MS;
        if (isLive) return;

        simTemp = Math.min(40, Math.max(18, +(simTemp + (Math.random() - 0.5) * 0.4).toFixed(1)));
        simHum = Math.min(90, Math.max(30, simHum + (Math.floor(Math.random() * 3) - 1)));
        updateSensorUI(simTemp, simHum);
    }, 3000);

    connectMQTT();
});