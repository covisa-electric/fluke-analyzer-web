(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Descubrimiento y selección de puertos serie autorizados (WebUSB en Android
// y Web Serial en escritorio).

const { listPorts, requestPort } = Fluke.modules["protocol/ports.js"];
const { el, state, transportMode } = Fluke.modules["ui/state.js"];
const { refreshButtons, updateDeviceInfo, appendLog, showError } = Fluke.modules["ui/render.js"];
const { closeScreenLink, clearScreenResults } = Fluke.modules["ui/screens.js"];

// Web Serial no expone el nombre COMx: solo podemos listar los puertos que el
// usuario ya autorizó. «Buscar otro puerto…» abre el diálogo del navegador.
const USB_VENDORS = {
  0x0403: "FTDI",
  0x067b: "Prolific",
  0x10c4: "Silicon Labs",
  0x1a86: "QinHeng",
  0x2341: "Arduino",
};

const USB_MODE = transportMode === "usb";

function hex4(value) {
  return (Number(value) || 0).toString(16).padStart(4, "0").toUpperCase();
}

function portLabel(port, index) {
  if (port.kind === "usb") {
    const { vendorId, productId, productName } = port.handle;
    const name = (productName || "USB-Serie").trim();
    return `${name} · FTDI ${hex4(vendorId)}:${hex4(productId)}`;
  }
  const { usbVendorId, usbProductId } = port.handle.getInfo?.() ?? {};
  if (!Number.isInteger(usbVendorId) || !Number.isInteger(usbProductId)) {
    return `COM ${index + 1}`;
  }
  const vendor = USB_VENDORS[usbVendorId];
  return `COM ${index + 1} · ${vendor ? `${vendor} ` : ""}${hex4(usbVendorId)}:${hex4(usbProductId)}`;
}

function samePort(a, b) {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.handle === b.handle) return true;
  if (a.kind !== "usb") return false;
  return Boolean(a.handle.serialNumber) &&
    a.handle.serialNumber === b.handle.serialNumber &&
    a.handle.vendorId === b.handle.vendorId &&
    a.handle.productId === b.handle.productId;
}

function rebuildPortSelect() {
  const previous = state.port;
  const placeholder = USB_MODE ? "Elegir dispositivo USB…" : "Elegir puerto…";
  el.portSelect.replaceChildren(new Option(placeholder, "", true, true));
  state.ports.forEach((port, index) => {
    el.portSelect.add(new Option(portLabel(port, index), String(index)));
  });
  if (!USB_MODE) el.portSelect.add(new Option("Buscar otro puerto…", "search"));

  const index = previous ? state.ports.findIndex((port) => samePort(port, previous)) : -1;
  el.portSelect.value = index >= 0 ? String(index) : "";
  refreshButtons();
}

async function loadPorts() {
  if (!transportMode) {
    state.ports = [];
    rebuildPortSelect();
    return;
  }
  try {
    state.ports = await listPorts();
  } catch (error) {
    appendLog(`No se pudo listar los puertos: ${error?.message || error}`);
  }
  rebuildPortSelect();
}

async function findPort() {
  if (!transportMode) return;
  try {
    const entry = await requestPort(); // debe venir del gesto del usuario
    if (!entry) return;
    let selected = state.ports.find((port) => samePort(port, entry));
    if (!selected) {
      state.ports.push(entry);
      selected = entry;
    }
    await selectPort(selected);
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
  Fluke.modules["ui/ports.js"] = { loadPorts, findPort, handlePortChange };
})(window);
