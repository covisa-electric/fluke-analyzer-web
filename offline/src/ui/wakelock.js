(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Mantiene la pantalla encendida mientras dura la descarga.

const { state } = Fluke.modules["ui/state.js"];
const { appendLog } = Fluke.modules["ui/render.js"];

async function requestWakeLock() {
  if (!("wakeLock" in navigator)) return;
  try {
    state.wakeLock = await navigator.wakeLock.request("screen");
    state.wakeLock.addEventListener("release", () => {
      state.wakeLock = null;
    });
  } catch (error) {
    appendLog(`Wake lock no disponible: ${error?.message || error}`);
  }
}

async function releaseWakeLock() {
  const lock = state.wakeLock;
  state.wakeLock = null;
  try {
    await lock?.release();
  } catch {
    // Ya se liberó sola al ocultar la pestaña.
  }
}
  Fluke.modules["ui/wakelock.js"] = { requestWakeLock, releaseWakeLock };
})(window);
