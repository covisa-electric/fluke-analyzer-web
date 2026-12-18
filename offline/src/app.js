(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Arranque de la aplicación y conexión de los eventos de la interfaz.

const { el, state, transportMode, transportReady } = Fluke.modules["ui/state.js"];
const { setUi, refreshButtons } = Fluke.modules["ui/render.js"];
const { loadPorts, findPort, handlePortChange } = Fluke.modules["ui/ports.js"];
const { closeScreenLink, listScreens, extractScreens, extractCurrentScreen, extractAllScreens } = Fluke.modules["ui/screens.js"];
const { download, cancelDownload, saveFile } = Fluke.modules["ui/download.js"];
const { requestWakeLock } = Fluke.modules["ui/wakelock.js"];

el.portSelect.addEventListener("change", handlePortChange);

el.searchPortButton.addEventListener("click", findPort);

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

// Mejor esfuerzo al recargar o cerrar la pestaña: manda un ESC directo al
// writer y cierra el transporte para no dejar el puerto atado tras recargar.
window.addEventListener("pagehide", () => {
  void closeScreenLink();
  if (state.ui === "downloading" && state.transport) {
    try {
      void state.transport.write(Uint8Array.of(0x1b)).catch(() => {});
    } catch {
      // El navegador puede haber cerrado ya el puerto.
    }
    try {
      void state.transport.close().catch(() => {});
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
  el.searchPortButton.hidden = transportMode !== "usb";
  if (!transportReady) {
    const userAgent = navigator.userAgent || "";
    const isIos = /iPad|iPhone|iPod/.test(userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    el.supportBanner.hidden = false;
    const hint = window.location.protocol === "file:"
      ? "Si abriste el archivo con doble clic, pruébalo desde GitHub Pages o http://localhost."
      : window.isSecureContext === false
        ? "Abre la página por HTTPS o localhost: WebUSB no está disponible en conexiones HTTP."
        : "";
    el.supportBanner.textContent = isIos
      ? "En iPhone y iPad los navegadores no permiten acceder al puerto USB serie. " +
        "Usa Chrome en Android con un adaptador OTG o Chrome o Edge en una computadora."
      : "Este navegador no soporta el acceso USB serie. En Android usa Chrome actualizado " +
        `con un adaptador OTG; en computadora, Chrome o Edge. ${hint}`;
  }
  await loadPorts();
  setUi("idle");
}

init();
  Fluke.modules["app.js"] = {  };
})(window);
