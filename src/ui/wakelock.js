// Mantiene la pantalla encendida mientras dura la descarga.

import { state } from "./state.js";
import { appendLog } from "./render.js";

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

export { requestWakeLock, releaseWakeLock };
