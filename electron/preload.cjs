const { contextBridge, ipcRenderer } = require('electron');

const bridgeApi = {
  isDesktop: true,
  platform: process.platform,
  setPlayerFullscreen: (fullscreen) => {
    ipcRenderer.send('cinema-set-fullscreen', Boolean(fullscreen));
  },
  setPlaybackActive: (active) => {
    ipcRenderer.send('cinema-set-playback-active', Boolean(active));
  },
  simulateScreenTap: (normX, normY) => {
    ipcRenderer.send('cinema-simulate-tap', Number(normX) || 0.5, Number(normY) || 0.5);
  },
  openExternalUrl: (url) => {
    if (typeof url === 'string' && url.trim()) {
      ipcRenderer.send('cinema-open-external', url.trim());
    }
  },
  downloadAndInstallApk: (url) => {
    if (typeof url === 'string' && url.trim()) {
      ipcRenderer.send('cinema-download-update', url.trim());
    }
  },
  getDeviceTelemetryJson: () => {
    try {
      return ipcRenderer.sendSync('cinema-get-device-telemetry') || '';
    } catch {
      return '';
    }
  },
};

try {
  if (process.contextIsolated) {
    contextBridge.exposeInMainWorld('AndroidCinemaBridge', bridgeApi);
  } else {
    window.AndroidCinemaBridge = bridgeApi;
  }
} catch (err) {
  window.AndroidCinemaBridge = bridgeApi;
}
