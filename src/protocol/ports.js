// Detección del transporte disponible y creación de transportes para los
// puertos seleccionados. En Android se prefiere WebUSB (Chrome no expone
// Web Serial para adaptadores FTDI); en escritorio se mantiene Web Serial.

import { requestSerialPort, SerialTransport } from "./serial.js";
import { getFtdiDevices, requestFtdiDevice, UsbFtdiTransport } from "./usb.js";

function isAndroid(nav) {
  return /Android/i.test(nav?.userAgent || nav?.platform || "");
}

function detectTransportMode(nav = typeof navigator !== "undefined" ? navigator : null) {
  if (!nav) return null;
  const usb = Boolean(nav.usb);
  const serial = Boolean(nav.serial);
  if (isAndroid(nav)) return usb ? "usb" : serial ? "serial" : null;
  return serial ? "serial" : usb ? "usb" : null;
}

const transportMode = detectTransportMode();
const transportReady = transportMode !== null;

async function listPorts() {
  if (transportMode === "serial") {
    const ports = await navigator.serial.getPorts();
    return ports.map((port) => ({ kind: "serial", handle: port }));
  }
  if (transportMode === "usb") {
    const devices = await getFtdiDevices();
    return devices.map((device) => ({ kind: "usb", handle: device }));
  }
  return [];
}

async function requestPort() {
  if (transportMode === "serial") {
    const port = await requestSerialPort();
    return port ? { kind: "serial", handle: port } : null;
  }
  if (transportMode === "usb") {
    const device = await requestFtdiDevice();
    return device ? { kind: "usb", handle: device } : null;
  }
  return null;
}

function createTransport(entry) {
  if (entry?.kind === "usb") return new UsbFtdiTransport(entry.handle);
  return new SerialTransport(entry.handle);
}

export {
  detectTransportMode,
  transportMode,
  transportReady,
  listPorts,
  requestPort,
  createTransport,
};
