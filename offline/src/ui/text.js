(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Mensajes de error y formato de valores para la interfaz.

const BUSY_MESSAGE =
  "No se pudo abrir el puerto serie: puede estar ocupado por Power Log Classic " +
  "u otra aplicación. Ciérrala y vuelve a intentarlo.";
const TIMEOUT_MESSAGE =
  "El Fluke no respondió. Comprueba el cable, que esté encendido y que la " +
  "sesión esté abierta en MEMORY.";
const LOST_MESSAGE =
  "Se perdió la conexión con el instrumento. Revisa el cable y vuelve a intentarlo.";
const GENERIC_MESSAGE = "No se pudo completar la descarga. Vuelve a intentarlo.";
const NO_REPLY_MESSAGE =
  "El analizador no respondió al cancelar. Pulsa una tecla en el equipo o apágalo " +
  "y enciéndelo antes de volver a descargar.";
const PORT_RELEASE_MESSAGE =
  "No se pudo liberar el puerto serie. Cierra esta pestaña o desconecta y vuelve " +
  "a conectar el cable USB antes de usar otra aplicación.";

function errorMessage(error) {
  const name = error?.name || "";
  const raw = error?.message || String(error);
  if (/lost|disconnect|desconect/i.test(raw)) return LOST_MESSAGE;
  if (name === "NetworkError" || name === "InvalidStateError" ||
      /failed to open|already open|access denied|busy|ocupad/i.test(raw)) {
    return BUSY_MESSAGE;
  }
  if (name === "TimeoutError" || name === "BusyError" ||
      /timeout|no respond|tiempo|ocupado/i.test(raw)) {
    return TIMEOUT_MESSAGE;
  }
  return GENERIC_MESSAGE;
}

function formatNumber(value) {
  return Number(value).toLocaleString("es-ES");
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${formatNumber(bytes)} B`;
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1).replace(".", ",")} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) {
    return seconds ? `${totalMinutes} min ${seconds} s` : `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}
  Fluke.modules["ui/text.js"] = { NO_REPLY_MESSAGE, PORT_RELEASE_MESSAGE, errorMessage, formatNumber, formatBytes, formatDuration };
})(window);
