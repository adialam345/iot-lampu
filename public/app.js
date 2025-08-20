// Firebase configuration
const firebaseConfig = {
    apiKey: "AIzaSyCULiFjFPSKZiDqkEwLy7EexQDol0-cluc",
    authDomain: "projectiot-c9ae8.firebaseapp.com",
    databaseURL: "https://projectiot-c9ae8-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "projectiot-c9ae8",
    storageBucket: "projectiot-c9ae8.firebasestorage.app",
    messagingSenderId: "925235619567",
    appId: "1:925235619567:web:56f6194432eae3fb1e5d1a",
    measurementId: "G-BEVYNNZK44"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const database = firebase.database();

// DOM Elements
document.addEventListener('DOMContentLoaded', () => {
    // Navigation
    const menuItems = document.querySelectorAll('.menu-item');
    
    // Controls
    const autoModeBtn = document.getElementById('autoMode');
    const manualModeBtn = document.getElementById('manualMode');
    const manualControls = document.getElementById('manualControls');
    const turnOnBtn = document.getElementById('turnOn');
    const turnOffBtn = document.getElementById('turnOff');
    
    // Status
    const lampStatus = document.getElementById('lampStatus');
    const motionStatus = document.getElementById('motionStatus');
    const connectionStatus = document.getElementById('connectionStatus');
    const deviceStatus = document.getElementById('deviceStatus');
    const lastSeen = document.getElementById('lastSeen');
    
    // History
    const activityLog = document.getElementById('activityLog');
    const clearHistoryBtn = document.getElementById('clearHistory');
    
    // Action buttons
    const refreshButtons = document.querySelectorAll('.action-btn[title="Refresh"]');

    // Initialize controls
    function initializeControls() {
        // Set initial mode to auto if not set
        database.ref('/lamp/mode').once('value', (snapshot) => {
            if (!snapshot.exists()) {
                database.ref('/lamp/mode').set('auto');
            }
        });

        // Set initial state to off if not set
        database.ref('/lamp/state').once('value', (snapshot) => {
            if (!snapshot.exists()) {
                database.ref('/lamp/state').set(0);
            }
        });
    }

    // Call initialization
    initializeControls();

    // Menu item click handlers
    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            menuItems.forEach(i => i.classList.remove('active'));
            item.classList.add('active');
        });
    });

    // Refresh button click handlers
    refreshButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            setLoading(btn, true);
            setTimeout(() => setLoading(btn, false), 1000);
            showToast('Memperbarui data...', 'info');
        });
    });

    // Monitor lamp mode from Firebase
    database.ref('/lamp/mode').on('value', (snapshot) => {
        const mode = snapshot.val();
        console.log('Current mode:', mode);
        
        if (mode === 'auto') {
            updateModeUI(true);
            if (manualControls) {
                manualControls.style.display = 'none';
            }
        } else if (mode === 'manual') {
            updateModeUI(false);
            if (manualControls) {
                manualControls.style.display = 'flex';
            }
        }
    });

    // Monitor lamp state from Firebase
    database.ref('/lamp/state').on('value', (snapshot) => {
        const state = snapshot.val();
        console.log('Current lamp state:', state);
        updateLampUI(state === 1);
    }, (error) => {
        console.error('Error monitoring lamp state:', error);
        handleFirebaseError(error, 'memantau status lampu');
    });

    let deviceOfflineTimeout;
    const OFFLINE_THRESHOLD_MS = 10000; // Mengubah menjadi 10 detik untuk debugging lebih cepat

    let lastKnownDeviceStatus = null; // null: unknown, true: online, false: offline
    let serverTimeOffset = 0; // Default to 0, will be updated by Firebase

    // Get Firebase server time offset
    database.ref('.info/serverTimeOffset').on('value', (snapshot) => {
        serverTimeOffset = snapshot.val() || 0;
        console.log('Firebase server time offset:', serverTimeOffset, 'ms');
    });

    // Function to update device status in UI
    function updateDeviceStatusUI(isOnline, rssi = 'N/A', lastPingTime = null) {
        if (!deviceStatus || !lastSeen) return;

        console.log(`[updateDeviceStatusUI] isOnline: ${isOnline}, lastKnownDeviceStatus: ${lastKnownDeviceStatus}`);

        if (isOnline) {
            deviceStatus.innerHTML = `
                <span class="status-dot"></span>
                <span class="status-text">Online (${rssi} dBm)</span>
            `;
            deviceStatus.classList.add('online');
            if (lastKnownDeviceStatus === false) {
                showToast('Perangkat online', 'success');
            }
        } else {
            deviceStatus.innerHTML = `<span class="status-dot"></span><span class="status-text">Perangkat Offline</span>`;
            deviceStatus.classList.remove('online');
            if (lastKnownDeviceStatus === true) {
                showToast('Perangkat offline', 'error');
            }
        }
        lastSeen.textContent = `Terakhir update: ${lastPingTime ? formatTimestamp(lastPingTime) : 'Tidak ada data'}`; 

        // Update the last known status only if it's actually different
        if (lastKnownDeviceStatus !== isOnline) {
            lastKnownDeviceStatus = isOnline;
        }
    }

    // Monitor lastPing from Firebase to determine device online/offline status
    database.ref('/device/lastPing').on('value', (snapshot) => {
        const lastPingTimestamp = snapshot.val();
        const currentTime = Date.now() + serverTimeOffset; // Adjust current time with server offset

        console.log(`[lastPing Listener] Raw lastPingTimestamp: ${lastPingTimestamp}, Adjusted current time: ${currentTime}`);

        // Clear any existing timeout
        if (deviceOfflineTimeout) {
            clearTimeout(deviceOfflineTimeout);
            console.log('[lastPing Listener] Cleared existing timeout.');
        }

        if (lastPingTimestamp) {
            const pingAge = currentTime - lastPingTimestamp; // Usia ping dalam ms
            console.log(`[lastPing Listener] PingAge: ${pingAge}ms, Threshold: ${OFFLINE_THRESHOLD_MS}ms`);

            if (pingAge > OFFLINE_THRESHOLD_MS) {
                // Ping terlalu tua, perangkat dianggap offline
                console.log('[lastPing Listener] Ping too old. Marking offline.');
                updateDeviceStatusUI(false, null, lastPingTimestamp);
            } else {
                // Ping masih baru, perangkat online
                console.log('[lastPing Listener] Ping recent. Marking online.');
                database.ref('/device/status/rssi').once('value', (rssiSnapshot) => {
                    const rssi = rssiSnapshot.val();
                    updateDeviceStatusUI(true, rssi, lastPingTimestamp);
                    console.log(`[lastPing Listener] RSSI fetched: ${rssi}`);
                });
                
                // Set a new timeout to mark device as offline if no new ping is received within the threshold
                const remainingTime = OFFLINE_THRESHOLD_MS - pingAge;
                console.log(`[lastPing Listener] Setting offline timeout for ${remainingTime}ms`);
                deviceOfflineTimeout = setTimeout(() => {
                    console.log('[lastPing Listener] Timeout triggered. Marking offline.');
                    updateDeviceStatusUI(false, null, lastPingTimestamp);
                }, remainingTime > 0 ? remainingTime : 100); // Pastikan timeout minimal 100ms
            }
        } else {
            // Tidak ada lastPing ditemukan, perangkat dianggap offline segera
            console.log('[lastPing Listener] No lastPing found. Marking offline immediately.');
            updateDeviceStatusUI(false);
        }
    }, (error) => {
        console.error('Error monitoring lastPing:', error);
        handleFirebaseError(error, 'memantau lastPing perangkat');
    });

    // Monitor motion sensor from Firebase
    database.ref('/sensor/gerakan').on('value', (snapshot) => {
        const motion = snapshot.val();
        updateMotionUI(motion === 1);
    });

    // Manual control button handlers
    if (turnOnBtn) {
        turnOnBtn.addEventListener('click', () => {
            database.ref('/lamp/state').set(1);
            showToast('Menyalakan lampu...', 'info');
        });
    }

    if (turnOffBtn) {
        turnOffBtn.addEventListener('click', () => {
            database.ref('/lamp/state').set(0);
            showToast('Mematikan lampu...', 'info');
        });
    }

    // Mode switch button handlers
    if (autoModeBtn) {
        autoModeBtn.addEventListener('click', () => {
            database.ref('/lamp/mode').set('auto');
            showToast('Mengaktifkan mode otomatis...', 'info');
        });
    }

    if (manualModeBtn) {
        manualModeBtn.addEventListener('click', () => {
            database.ref('/lamp/mode').set('manual');
            showToast('Mengaktifkan mode manual...', 'info');
        });
    }

    // Connection status handling
    const connectedRef = database.ref('.info/connected');
    connectedRef.on('value', (snap) => {
        if (snap.val() === true) {
            connectionStatus.innerHTML = '<span class="status-dot"></span><span class="status-text">Terhubung ke Firebase</span>';
            connectionStatus.classList.add('online');
            enableControls();
        } else {
            connectionStatus.innerHTML = '<span class="status-dot"></span><span class="status-text">Menghubungkan ke sistem...</span>';
            connectionStatus.classList.remove('online');
            disableControls();
        }
    });

    // Enable/disable controls
    function enableControls() {
        [autoModeBtn, manualModeBtn, turnOnBtn, turnOffBtn].forEach(btn => {
            if (btn) {
                btn.disabled = false;
                btn.style.opacity = '1';
            }
        });
    }

    function disableControls() {
        [autoModeBtn, manualModeBtn, turnOnBtn, turnOffBtn].forEach(btn => {
            if (btn) {
                btn.disabled = true;
                btn.style.opacity = '0.6';
            }
        });
    }

    // Format timestamp
    function formatTimestamp(timestamp) {
        const date = new Date(timestamp);
        return date.toLocaleString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    }

    // Add activity to history
    function addActivityToHistory(activity, timestamp = Date.now()) {
        const activityLog = document.getElementById('activityLog');
        if (!activityLog) return;

        const activityElement = document.createElement('div');
        activityElement.className = 'activity-item';
        
        const timeElement = document.createElement('span');
        timeElement.className = 'activity-time';
        timeElement.textContent = formatTimestamp(timestamp);
        
        const textElement = document.createElement('span');
        textElement.className = 'activity-text';
        textElement.textContent = activity;
        
        activityElement.appendChild(timeElement);
        activityElement.appendChild(textElement);
        
        activityLog.insertBefore(activityElement, activityLog.firstChild);
        
        // Keep only last 50 activities
        while (activityLog.children.length > 50) {
            activityLog.removeChild(activityLog.lastChild);
        }
    }

    // Update UI based on lamp state
    function updateLampUI(isOn) {
        if (!lampStatus) return;

        const bulb = lampStatus.querySelector('.bulb');
        const statusText = document.getElementById('lampStatusText');
        const statusDesc = document.getElementById('lampStatusDesc');
        
        if (bulb && statusText && statusDesc) {
            if (isOn) {
                bulb.classList.add('on');
                statusText.textContent = 'Menyala';
                statusDesc.textContent = 'Lampu saat ini menyala';
                addActivityToHistory('Lampu menyala');
            } else {
                bulb.classList.remove('on');
                statusText.textContent = 'Mati';
                statusDesc.textContent = 'Lampu saat ini mati';
                addActivityToHistory('Lampu mati');
            }
        }
    }

    // Error handling for Firebase operations
    function handleFirebaseError(error, operation) {
        console.error(`Error during ${operation}:`, error);
        showToast(`Gagal ${operation}`, 'error');
        
        // Add error to activity log
        const activityLog = document.getElementById('activityLog');
        if (activityLog) {
            const errorElement = document.createElement('div');
            errorElement.className = 'activity-item error';
            errorElement.innerHTML = `
                <span class="activity-time">${formatTimestamp(Date.now())}</span>
                <span class="activity-text">Error: ${operation} gagal</span>
            `;
            activityLog.insertBefore(errorElement, activityLog.firstChild);
        }
    }

    // Retry mechanism for Firebase operations
    function retryOperation(operation, maxRetries = 3) {
        let retries = 0;
        
        function attempt() {
            return operation().catch(error => {
                if (retries < maxRetries) {
                    retries++;
                    console.log(`Retrying operation (${retries}/${maxRetries})...`);
                    return new Promise(resolve => setTimeout(resolve, 1000 * retries))
                        .then(attempt);
                }
                throw error;
            });
        }
        
        return attempt();
    }

    // Update UI based on mode
    function updateModeUI(isAuto) {
        if (!autoModeBtn || !manualModeBtn) return;

        if (isAuto) {
            autoModeBtn.classList.add('active');
            manualModeBtn.classList.remove('active');
            if (manualControls) {
                manualControls.style.display = 'none';
            }
        } else {
            autoModeBtn.classList.remove('active');
            manualModeBtn.classList.add('active');
            if (manualControls) {
                manualControls.style.display = 'flex';
            }
        }
    }

    // Update motion status UI
    function updateMotionUI(detected) {
        if (!motionStatus) return;

        const icon = detected ? 'fa-walking' : 'fa-person-walking-slash';
        const text = detected ? 'Gerakan Terdeteksi' : 'Tidak ada gerakan';
        motionStatus.innerHTML = `
            <i class="fas ${icon}"></i>
            <span>${text}</span>
        `;
        
        // Animasi sensor-waves
        const sensorWaves = document.querySelector('.sensor-waves');
        if (sensorWaves) {
            if (detected) {
                sensorWaves.classList.add('active');
            } else {
                sensorWaves.classList.remove('active');
            }
        }
        
        if (detected) {
            motionStatus.classList.add('active');
            addActivityToHistory('Gerakan terdeteksi');
        } else {
            motionStatus.classList.remove('active');
        }
    }

    // Toast notification function
    function showToast(message, type = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `
            <i class="fas ${type === 'success' ? 'fa-check-circle' : type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle'}"></i>
            <span>${message}</span>
        `;
        document.body.appendChild(toast);
        
        // Show toast
        setTimeout(() => toast.classList.add('show'), 100);
        
        // Remove toast after 3 seconds
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    // Load history on startup and listen for new activities
    function loadActivityHistory() {
        const activityLog = document.getElementById('activityLog');
        if (!activityLog) return;

        // Clear existing activities first to prevent duplicates on initial load/re-render
        activityLog.innerHTML = ''; 

        // Load last 50 activities and listen for new ones
        database.ref('/history').orderByChild('timestamp').limitToLast(50).on('child_added', (snapshot) => {
            const activityData = snapshot.val();
            // Add to history only if not already present (to prevent duplicates if listener re-attaches)
            // A simpler way is to clear history on re-attach or manage unique keys
            const existingItem = activityLog.querySelector(`[data-key="${snapshot.key}"]`);
            if (!existingItem) {
                const activityElement = document.createElement('div');
                activityElement.className = 'activity-item';
                activityElement.setAttribute('data-key', snapshot.key); // Add data-key for identification
                
                const timeElement = document.createElement('span');
                timeElement.className = 'activity-time';
                timeElement.textContent = formatTimestamp(activityData.timestamp);
                
                const textElement = document.createElement('span');
                textElement.className = 'activity-text';
                textElement.textContent = activityData.activity;
                
                activityElement.appendChild(timeElement);
                activityElement.appendChild(textElement);
                
                activityLog.insertBefore(activityElement, activityLog.firstChild); // Insert at the beginning

                // Keep only last 50 activities (this might be redundant with limitToLast, but good for safety)
                while (activityLog.children.length > 50) {
                    activityLog.removeChild(activityLog.lastChild);
                }
            }
        }, (error) => {
            console.error('Error loading activity history:', error);
            handleFirebaseError(error, 'memuat riwayat aktivitas');
        });
    }

    // Initialize monitoring and history
    loadActivityHistory();

    // Ensure initial call to update device status after page load
    // This will trigger the lastPing listener once to set the initial state
    database.ref('/device/lastPing').once('value');

    // Clear history function
    function clearHistory() {
        const activityLog = document.getElementById('activityLog');
        if (!activityLog) return;

        // Clear from DOM
        activityLog.innerHTML = '';
        
        // Clear from Firebase
        database.ref('/history').remove()
            .then(() => {
                showToast('Riwayat berhasil dihapus', 'success');
            })
            .catch((error) => {
                console.error('Error clearing history:', error);
                showToast('Gagal menghapus riwayat', 'error');
            });
    }

    // Add clear history button event listener
    if (clearHistoryBtn) {
        clearHistoryBtn.addEventListener('click', clearHistory);
    }

    // Add loading state to buttons
    function setLoading(element, isLoading) {
        if (isLoading) {
            element.classList.add('loading');
            element.disabled = true;
        } else {
            element.classList.remove('loading');
            element.disabled = false;
        }
    }
}); 