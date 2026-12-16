// Descubrimiento y selección de puertos serie autorizados.

import { requestSerialPort } from "../protocol/serial.js";
import { el, state, webSerialReady } from "./state.js";
import { refreshButtons, updateDeviceInfo, appendLog, showError } from "./render.js";
import { closeScreenLink, clearScreenResults } from "./screens.js";

// Web Serial no expone el nombre COMx: solo podemos listar los puertos que el
// usuario ya autorizó. «Buscar otro puerto…» abre el diálogo del navegador.
const USB_VENDORS = {
  0x0403: "FTDI",
  0x067b: "Prolific",
  0x10c4: "Silicon Labs",
  0x1a86: "QinHeng",
  0x2341: "Arduino",
};

function portLabel(port, index) {
  const { usbVendorId, usbProductId } = port.getInfo?.() ?? {};
  if (!Number.isInteger(usbVendorId) || !Number.isInteger(usbProductId)) {
    return `COM ${index + 1}`;
  }
  const hex = (value) => value.toString(16).padStart(4, "0").toUpperCase();
  const vendor = USB_VENDORS[usbVendorId];
  return `COM ${index + 1} · ${vendor ? `${vendor} ` : ""}${hex(usbVendorId)}:${hex(usbProductId)}`;
}

function rebuildPortSelect() {
  const previous = state.port;
  el.portSelect.replaceChildren(new Option("Elegir puerto…", "", true, true));
  state.ports.forEach((port, index) => {
    el.portSelect.add(new Option(portLabel(port, index), String(index)));
  });
  el.portSelect.add(new Option("Buscar otro puerto…", "search"));

  const index = previous ? state.ports.indexOf(previous) : -1;
  el.portSelect.value = index >= 0 ? String(index) : "";
  refreshButtons();
}

async function loadPorts() {
  if (!webSerialReady) {
    rebuildPortSelect();
    return;
  }
  try {
    state.ports = await navigator.serial.getPorts();
  } catch (error) {
    appendLog(`No se pudo listar los puertos: ${error?.message || error}`);
  }
  rebuildPortSelect();
}

async function findPort() {
  try {
    const port = await requestSerialPort(); // debe venir del gesto del usuario
    if (!port) return;
    if (!state.ports.includes(port)) state.ports.push(port);
    await selectPort(port);
  } catch (error) {
    // Cerrar el diálogo de puertos no es un error.
    if (error?.name !== "NotFoundError") showError(error);
    rebuildPortSelect();
  }
}

async function handlePortChange() {
  const value = el.portSelect.value;
  if (value === "search") return findPort();
  if (value !== "") await selectPort(state.ports[Number(value)] ?? null);
}

async function selectPort(port) {
  if (state.port !== port) await closeScreenLink();
  state.port = port;
  state.ident = "";
  state.screenCaptures = [];
  el.screenSelect.replaceChildren(new Option("Primero lista las capturas…", ""));
  clearScreenResults();
  el.screenStatus.textContent = "";
  updateDeviceInfo();
  rebuildPortSelect();
}

export { loadPorts, findPort, handlePortChange };
