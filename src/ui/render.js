// Paneles, botones, progreso, resumen y errores de la interfaz.

import { el, state, webSerialReady } from "./state.js";
import { formatDateTimeWithMs } from "../data/format.js";
import {
  NO_REPLY_MESSAGE,
  errorMessage,
  formatNumber,
  formatBytes,
  formatDuration,
} from "./text.js";

const PANELS_BY_STATE = {
  idle: ["idlePanel"], downloading: ["progressPanel"], done: ["donePanel"],
  error: ["errorPanel"], cancelled: ["errorPanel"],
};

function setUi(ui) {
  state.ui = ui;
  for (const id of ["idlePanel", "progressPanel", "donePanel", "errorPanel"]) {
    el[id].hidden = !PANELS_BY_STATE[ui].includes(id);
  }
  refreshButtons();
}

function updateDeviceInfo() {
  el.deviceInfo.textContent = state.ident ? displayIdentity(state.ident) : "";
}

function refreshButtons() {
  const idle = state.ui !== "downloading";
  const screenReady = idle && !!state.port && !state.screenBusy;
  const disabled = {
    portSelect: !idle || !webSerialReady,
    downloadButton: !idle || !state.port || state.screenBusy,
    cancelButton: idle,
    retryButton: !idle || state.screenBusy,
    saveCsvButton: state.ui !== "done",
    saveTxtButton: state.ui !== "done",
    listScreensButton: !screenReady,
    screenSelect: !screenReady || !state.screenCaptures.length,
    downloadCurrentButton: !screenReady,
    downloadAllScreensButton: !screenReady || !state.screenCaptures.length,
  };
  for (const [id, isDisabled] of Object.entries(disabled)) el[id].disabled = isDisabled;
  el.retryButton.textContent = state.port ? "Reintentar" : "Buscar puerto";
  const selectedScreen = el.screenSelect.value;
  el.downloadScreenButton.disabled = !screenReady ||
    !state.screenCaptures.some((capture) => capture.selector === selectedScreen);
}

function displayIdentity(ident) {
  const parts = (ident || "").split(";").map((part) => part.trim()).filter(Boolean);
  return parts.length >= 2 ? `${parts[0]} ${parts[1]}` : parts[0] || "";
}

function appendLog(message) {
  const now = new Date();
  const time = now.toTimeString().slice(0, 8);
  state.logLines.push(`[${time}] ${message}`);
  if (state.logLines.length > 600) state.logLines.splice(0, state.logLines.length - 600);
  el.logOutput.textContent = state.logLines.join("\n");
  el.logOutput.scrollTop = el.logOutput.scrollHeight;
}

function resetProgressUi() {
  el.stageTitle.textContent = "Descargando registro";
  el.stageDetail.textContent = "Preparando el enlace…";
  el.progressFill.style.width = "0%";
  el.progressBar.classList.add("is-indeterminate");
  el.progressBar.setAttribute("aria-valuenow", "0");
  el.progressPercent.textContent = "0 %";
  el.progressBytes.textContent = "";
  el.progressEta.textContent = "Tiempo restante: calculando…";
  el.cancelButton.textContent = "Cancelar";
}

function handleStage(stage) {
  const labels = {
    setup: "Configurando el instrumento…",
    size: "Consultando el tamaño del registro…",
    header: "Leyendo la cabecera de la sesión…",
    samples: "Descargando bloques de muestras…",
    close: "Cerrando la sesión…",
    done: "Preparando el resumen…",
  };
  el.stageDetail.textContent = labels[stage] || "Trabajando…";
}

function handleProgress({ received, expected, blocks, elapsedMs }) {
  const pct = expected > 0 ? Math.min(100, (100 * received) / expected) : 0;
  const now = performance.now();
  if (now - state.lastProgressPaint < 80 && received < expected) return;
  state.lastProgressPaint = now;

  el.progressBar.classList.remove("is-indeterminate");
  el.progressFill.style.width = `${pct.toFixed(2)}%`;
  el.progressBar.setAttribute("aria-valuenow", String(Math.round(pct)));
  el.progressPercent.textContent = `${pct >= 100 ? 100 : Math.floor(pct)} %`;
  el.progressBytes.textContent = `${formatBytes(received)} de ${formatBytes(expected)}` +
    (blocks ? ` · bloque ${formatNumber(blocks)}` : "");

  el.progressEta.textContent = received > 0 && elapsedMs > 0
    ? `Tiempo restante: ${formatDuration((elapsedMs * (expected - received)) / received)}`
    : "Tiempo restante: calculando…";
}

function renderDone(result, freed) {
  const { table, samples } = result;
  // iterar_filas suma un intervalo antes de la primera fila.
  const first = table.t0 + table.intervalMs;
  const last = table.t0 + table.intervals * table.intervalMs;
  const interval = table.intervalMs % 60000 === 0
    ? `${table.intervalMs / 60000} min`
    : `${table.intervalMs / 1000} s`;

  el.summaryIntervals.textContent = formatNumber(table.intervals);
  el.summaryStart.textContent = formatDateTimeWithMs(first);
  el.summaryEnd.textContent = formatDateTimeWithMs(last);
  el.summaryExtra.textContent = `${formatNumber(table.channels.length)} canales · ` +
    `intervalo de ${interval} · ${formatBytes(samples.length)} de muestras`;

  el.incompleteBanner.hidden = !result.incomplete;
  el.incompleteBanner.textContent = result.incomplete
    ? `Descarga incompleta: se recibieron ${formatBytes(samples.length)} de ` +
      `${formatBytes(result.expected)}. Los archivos contienen solo los intervalos completos.` +
      (freed ? "" : `\n${NO_REPLY_MESSAGE}`)
    : "";
  el.saveStatus.textContent = "";
}

function showError(error, freed = true) {
  el.errorTitle.textContent = "No se pudo completar";
  el.errorMessage.textContent = errorMessage(error) + (freed ? "" : `\n\n${NO_REPLY_MESSAGE}`);
  appendLog(`${error?.name || "Error"}: ${error?.message || error}`);
  setUi("error");
}

function showCancelled(freed = true) {
  el.errorTitle.textContent = "Descarga cancelada";
  el.errorMessage.textContent =
    "Se detuvo la descarga y se cerró el puerto serie. El analizador no se modificó. " +
    "Pulsa Descargar para intentarlo de nuevo." +
    (freed ? "" : `\n\n${NO_REPLY_MESSAGE}`);
  setUi("cancelled");
}

export {
  setUi,
  updateDeviceInfo,
  refreshButtons,
  appendLog,
  resetProgressUi,
  handleStage,
  handleProgress,
  renderDone,
  showError,
  showCancelled,
};
