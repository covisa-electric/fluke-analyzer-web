// Arranque de la aplicación y conexión de los eventos de la interfaz.

import { el, state, webSerialReady } from "./ui/state.js";
import { setUi, refreshButtons } from "./ui/render.js";
import { loadPorts, findPort, handlePortChange } from "./ui/ports.js";
import {
  closeScreenLink,
  listScreens,
  extractScreens,
  extractCurrentScreen,
  extractAllScreens,
} from "./ui/screens.js";
import { download, cancelDownload, saveFile } from "./ui/download.js";
import { requestWakeLock } from "./ui/wakelock.js";

el.portSelect.addEventListener("change", handlePortChange);

el.downloadButton.addEventListener("click", download);

el.cancelButton.addEventListener("click", cancelDownload);

el.retryButton.addEventListener("click", () => {
  state.port ? download() : findPort();
});

el.saveCsvButton.addEventListener("click", () => {
  saveFile("csv");
});

el.saveTxtButton.addEventListener("click", () => {
  saveFile("txt");
});

el.listScreensButton.addEventListener("click", listScreens);
el.screenSelect.addEventListener("change", refreshButtons);
el.downloadScreenButton.addEventListener("click", () => {
  const capture = state.screenCaptures.find((item) => item.selector === el.screenSelect.value);
  if (capture) extractScreens([capture]);
});
el.downloadCurrentButton.addEventListener("click", extractCurrentScreen);
el.downloadAllScreensButton.addEventListener("click", extractAllScreens);

window.addEventListener("beforeunload", (event) => {
  if (state.ui === "downloading") {
    event.preventDefault();
    event.returnValue = "";
  }
});

// Mejor esfuerzo al cerrar la pestaña: un ESC directo al writer, sin await.
window.addEventListener("pagehide", () => {
  void closeScreenLink();
  if (state.ui === "downloading" && state.transport) {
    try {
      state.transport.write(Uint8Array.of(0x1b));
    } catch {
      // El navegador puede haber cerrado ya el puerto.
    }
  }
});

document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && state.ui === "downloading" && !state.wakeLock) {
    await requestWakeLock();
  }
});

async function init() {
  if (!webSerialReady) {
    el.supportBanner.hidden = false;
    el.supportBanner.textContent =
      "Este navegador no soporta Web Serial. Usa Chrome o Edge actualizado. " +
      (window.location.protocol === "file:"
        ? "Si abriste el archivo con doble clic, pruébalo desde GitHub Pages o http://localhost."
        : "");
  }
  await loadPorts();
  setUi("idle");
}

init();
