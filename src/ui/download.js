// Descarga de sesiones y guardado de los archivos CSV/TXT.

import { SerialTransport } from "../protocol/serial.js";
import { FlukeLink } from "../protocol/link.js";
import { abortTransfer } from "../protocol/transfer.js";
import { identifyInstrument } from "../protocol/session.js";
import { downloadSession } from "../protocol/download.js";
import { writeCsv, writeTxt } from "../data/export.js";
import { loadCheckpoint, resultFromCheckpoint } from "../data/checkpoint.js";
import { el, state } from "./state.js";
import {
  appendLog,
  setUi,
  updateDeviceInfo,
  resetProgressUi,
  handleStage,
  handleProgress,
  renderDone,
  showError,
  showCancelled,
} from "./render.js";
import { closeScreenLink, downloadBlob } from "./screens.js";
import { requestWakeLock, releaseWakeLock } from "./wakelock.js";

// Suelta las referencias al enlace; abortTransfer o close ya cerraron el puerto.
function dropLink(keepIdentity = false) {
  state.transport = null;
  state.opened = false;
  if (!keepIdentity) {
    state.ident = "";
    updateDeviceInfo();
  }
}

async function download() {
  if (state.ui === "downloading" || !state.port) return;

  await closeScreenLink();

  state.result = null;
  state.ident = "";
  updateDeviceInfo();

  const transport = new SerialTransport(state.port);
  const link = new FlukeLink(transport, { onLog: appendLog });
  state.transport = transport;
  state.opened = false;
  state.controller = new AbortController();
  link.signal = state.controller.signal;
  state.lastProgressPaint = 0;

  resetProgressUi();
  setUi("downloading");
  await requestWakeLock();

  let activeSessionKey = null;
  try {
    await link.open();
    state.opened = true;
    state.ident = (await identifyInstrument(link)) || "";
    updateDeviceInfo();

    const result = await downloadSession(link, {
      ident: state.ident,
      onStage: handleStage,
      onProgress: handleProgress,
      onSession: (key) => { activeSessionKey = key; },
    });
    state.result = result;
    let freed = true;
    if (result.needsAbort ?? result.incomplete) {
      // Sin IM de cierre: se aborta la transferencia y se libera el puerto.
      freed = await abortTransfer(link).catch(() => false);
    } else {
      freed = await link.close();
      if (!freed) {
        // Un segundo intento tras ESC/CR suele soltar el puerto si quedó a medias.
        freed = await abortTransfer(link).catch(() => false);
      }
    }
    dropLink(true);
    renderDone(result, freed);
    setUi("done");
  } catch (error) {
    const cancelled = error?.name === "CancelledError" || error?.name === "AbortError";
    let recovered = null;
    if (!cancelled) {
      try {
        const record = await loadCheckpoint();
        if (record?.complete && record.key === activeSessionKey) {
          recovered = resultFromCheckpoint(record);
        }
      } catch {
        recovered = null;
      }
    }
    // También cubre una cancelación durante la apertura: si el transporte ya
    // abrió el puerto, abortTransfer lo cierra aunque state.opened sea false.
    const freed = await abortTransfer(link).catch(() => false);
    if (recovered) {
      state.result = recovered;
      appendLog(`Descarga completa recuperada de la caché (${recovered.samples.length} B).`);
      dropLink(true);
      renderDone(recovered, freed);
      setUi("done");
    } else {
      dropLink();
      if (cancelled) {
        showCancelled(freed);
      } else {
        showError(error, freed);
      }
    }
  } finally {
    await releaseWakeLock();
    state.controller = null;
  }
}

async function saveFile(kind) {
  if (state.ui !== "done" || !state.result) return;

  const { table, samples } = state.result;
  const isCsv = kind === "csv";
  const fileName = isCsv ? "datos_fluke.csv" : "datos_fluke.txt";

  el.saveStatus.textContent = `Generando ${fileName}…`;
  await new Promise((resolve) => setTimeout(resolve, 0));
  try {
    const bytes = isCsv ? writeCsv(table, samples) : writeTxt(table, samples);
    const blob = new Blob([bytes], {
      type: isCsv ? "text/csv;charset=utf-8" : "text/plain;charset=windows-1252",
    });
    downloadBlob(fileName, blob);
    el.saveStatus.textContent = `Descarga iniciada: ${fileName}`;
  } catch (error) {
    el.saveStatus.textContent = `No se pudo generar ${fileName}.`;
    appendLog(`Guardar ${fileName}: ${error?.stack || error}`);
  }
}

function cancelDownload() {
  if (state.ui !== "downloading" || !state.controller || state.controller.signal.aborted) return;
  el.cancelButton.disabled = true;
  el.cancelButton.textContent = "Cancelando…";
  state.controller.abort();
}

export { download, cancelDownload, saveFile };
