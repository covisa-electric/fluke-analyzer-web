(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Transporte WebUSB para cables USB-Serie con chip FTDI (FT232R y familia).
// Chrome en Android expone WebUSB pero no Web Serial para estos adaptadores,
// así que se configuran el UART y los endpoints USB directamente.

const { BufferedTransport } = Fluke.modules["protocol/buffer.js"];

const FTDI_VENDOR_ID = 0x0403;
const FTDI_FILTERS = [{ vendorId: FTDI_VENDOR_ID }];

// Peticiones de control del vendedor (bRequest) y sus valores.
const SIO_RESET = 0x00;
const SIO_SET_MODEM_CTRL = 0x01;
const SIO_SET_FLOW_CTRL = 0x02;
const SIO_SET_BAUD_RATE = 0x03;
const SIO_SET_DATA = 0x04;
const SIO_SET_LATENCY_TIMER = 0x09;

const RESET_SIO = 0x0000;
const RESET_PURGE_RX = 0x0001;
const RESET_PURGE_TX = 0x0002;

const DATA_8N1 = 0x0008;
// El chip retiene un paquete parcial hasta que vence este temporizador. Debe
// quedar por debajo del silencio de 15 ms que usa FlukeLink.readSome().
const LATENCY_TIMER_MS = 4;
const FTDI_STATUS_HEADER = 2;
const DEFAULT_PACKET_SIZE = 64;
const BAUD_RATE = 57600;

function isWebUsbSupported() {
  return typeof navigator !== "undefined" && "usb" in navigator;
}

function isFtdiDevice(device) {
  return Number(device?.vendorId) === FTDI_VENDOR_ID;
}

async function getFtdiDevices() {
  if (!isWebUsbSupported()) return [];
  const devices = await navigator.usb.getDevices();
  return devices.filter(isFtdiDevice);
}

function requestFtdiDevice() {
  // Debe llamarse directamente desde un manejador de clic.
  return navigator.usb.requestDevice({ filters: FTDI_FILTERS });
}

// Codifica el divisor de baudios para FT232R/FT-X y chips equivalentes
// (reloj de 48 MHz), igual que ftdi_sio y libftdi. Los chips de alta
// velocidad (FT2232H/FT4232H/FT232H) usan un reloj de 120 MHz con
// prescalador de 10.
function encodeBaudRate(baudRate, { highSpeed = false } = {}) {
  const divfrac = [0, 3, 2, 4, 1, 5, 6, 7];
  let divisor3;
  let divisor;
  if (highSpeed) {
    divisor3 = Math.round((8 * 120000000) / (10 * baudRate));
    divisor = divisor3 >> 3;
    divisor |= divfrac[divisor3 & 0x7] << 14;
    if (divisor === 1) divisor = 0;
    else if (divisor === 0x4001) divisor = 1;
    divisor |= 0x00020000;
  } else {
    divisor3 = Math.round(48000000 / (2 * baudRate));
    divisor = divisor3 >> 3;
    divisor |= divfrac[divisor3 & 0x7] << 14;
    // Casos especiales para las velocidades máximas.
    if (divisor === 1) divisor = 0;
    else if (divisor === 0x4001) divisor = 1;
  }
  return {
    value: divisor & 0xffff,
    high: (divisor >>> 16) & 0xffff,
  };
}

function isHighSpeedDevice(device) {
  // bcdDevice: 0x0700 FT2232H, 0x0800 FT4232H, 0x0900 FT232H.
  const major = Number(device?.deviceVersionMajor);
  if (major === 7 || major === 8 || major === 9) return true;
  return device?.productId === 0x6011 || device?.productId === 0x6014;
}

class UsbFtdiTransport extends BufferedTransport {
  constructor(device) {
    super();
    this.device = device;
    this.interfaceNumber = 0;
    this.inEndpoint = 0;
    this.outEndpoint = 0;
    this.inPacketSize = DEFAULT_PACKET_SIZE;
    this.portIndex = 1;
    this.multiPort = false;
    this.highSpeed = isHighSpeedDevice(device);
    this.readLoopPromise = null;
    this.deviceClosePromise = null;
  }

  async controlOut(request, value, index) {
    const result = await this.device.controlTransferOut({
      requestType: "vendor",
      recipient: "device",
      request,
      value,
      index,
    });
    if (result?.status && result.status !== "ok") {
      throw new Error(`Transferencia de control FTDI fallida (${request}): ${result.status}`);
    }
  }

  findSerialInterfaces() {
    const interfaces = this.device.configuration?.interfaces ?? [];
    const found = [];
    for (const iface of interfaces) {
      const alternates = iface.alternates ?? (iface.alternate ? [iface.alternate] : []);
      for (const alt of alternates) {
        const inEp = alt.endpoints?.find((ep) => ep.direction === "in" && ep.type === "bulk");
        const outEp = alt.endpoints?.find((ep) => ep.direction === "out" && ep.type === "bulk");
        if (inEp && outEp) {
          found.push({
            iface,
            alt,
            inEp,
            outEp,
            vendor: alt.interfaceClass === 0xff,
          });
          break;
        }
      }
    }
    return found;
  }

  async open({ baudRate = BAUD_RATE } = {}) {
    await this.device.open();
    this.opened = true;
    try {
      if (!this.device.configuration) {
        const value = this.device.configurations?.find((config) => config.interfaces.length)
          ?.configurationValue ?? 1;
        await this.device.selectConfiguration(value);
      }

      const candidates = this.findSerialInterfaces();
      const found = candidates.find((item) => item.vendor) ?? candidates[0];
      if (!found) {
        throw new Error("El dispositivo USB no expone una interfaz serie FTDI con lectura y escritura.");
      }
      this.interfaceNumber = found.iface.interfaceNumber;
      this.inEndpoint = found.inEp.endpointNumber;
      this.outEndpoint = found.outEp.endpointNumber;
      this.inPacketSize = found.inEp.packetSize || DEFAULT_PACKET_SIZE;
      this.multiPort = candidates.length > 1;
      // wIndex de las peticiones de control: 1 para el puerto A.
      this.portIndex = this.interfaceNumber + 1;

      await this.device.claimInterface(this.interfaceNumber);
      if (found.alt.alternateSetting) {
        await this.device.selectAlternateInterface(this.interfaceNumber, found.alt.alternateSetting);
      }

      await this.controlOut(SIO_RESET, RESET_SIO, this.portIndex);
      await this.controlOut(SIO_RESET, RESET_PURGE_RX, this.portIndex);
      await this.controlOut(SIO_RESET, RESET_PURGE_TX, this.portIndex);
      const baud = encodeBaudRate(baudRate, { highSpeed: this.highSpeed });
      const baudIndex = this.highSpeed || this.multiPort
        ? ((baud.high << 8) | this.portIndex)
        : baud.high;
      await this.controlOut(SIO_SET_BAUD_RATE, baud.value, baudIndex);
      await this.controlOut(SIO_SET_DATA, DATA_8N1, this.portIndex);
      await this.controlOut(SIO_SET_FLOW_CTRL, 0x0000, this.portIndex);
      await this.controlOut(SIO_SET_LATENCY_TIMER, LATENCY_TIMER_MS, this.portIndex);
    } catch (error) {
      await this.device.close().catch(() => {});
      this.opened = Boolean(this.device.opened);
      throw error;
    }
    this.readLoopPromise = this.readLoop();
  }

  async readLoop() {
    try {
      for (;;) {
        if (this.closed) break;
        const result = await this.device.transferIn(this.inEndpoint, this.inPacketSize);
        if (this.closed) break;
        if (result?.status === "stall") {
          await this.device.clearHalt("in", this.inEndpoint);
          continue;
        }
        if (result?.status === "babble") {
          throw new Error("Transferencia USB FTDI con más datos de los solicitados.");
        }
        if (result?.status !== "ok" || !result.data) continue;
        const packet = new Uint8Array(
          result.data.buffer,
          result.data.byteOffset,
          result.data.byteLength,
        );
        // FTDI antepone dos bytes de estado módem/línea a cada paquete USB.
        if (packet.length <= FTDI_STATUS_HEADER) continue;
        this.push(packet.subarray(FTDI_STATUS_HEADER));
      }
    } catch (error) {
      if (!this.closed) this.error = error;
    } finally {
      this.closed = true;
      this.notify();
    }
  }

  async write(bytes) {
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = offset === 0 ? bytes : bytes.subarray(offset);
      const result = await this.device.transferOut(this.outEndpoint, chunk);
      if (!result || result.status !== "ok") {
        throw new Error(`Transferencia USB de escritura fallida${result?.status ? `: ${result.status}` : ""}.`);
      }
      const written = result.bytesWritten ?? chunk.length;
      if (written <= 0) throw new Error("Transferencia USB de escritura vacía.");
      offset += written;
    }
  }

  async setSignals({ dataTerminalReady, requestToSend } = {}) {
    let value = 0;
    if (dataTerminalReady !== undefined) value |= 0x0100 | (dataTerminalReady ? 0x0001 : 0);
    if (requestToSend !== undefined) value |= 0x0200 | (requestToSend ? 0x0002 : 0);
    if (value !== 0) await this.controlOut(SIO_SET_MODEM_CTRL, value, this.portIndex);
  }

  async close() {
    // Ningún paso puede bloquear el cierre: si el dispositivo no responde a
    // una petición, se abandona y se reintenta cerrar la interfaz.
    const attempt = async (action, timeoutMs = 500) => {
      let timer = null;
      try {
        await Promise.race([
          Promise.resolve().then(() => action?.()),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
          }),
        ]);
        return true;
      } catch {
        // El recurso pudo liberarse ya o el dispositivo desconectarse.
        return false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    const waitForReadLoop = () => {
      const pending = this.readLoopPromise;
      if (!pending) return Promise.resolve();
      return new Promise((resolve) => {
        let timer = null;
        const done = () => {
          if (timer) clearTimeout(timer);
          resolve();
        };
        timer = setTimeout(done, 250);
        Promise.resolve(pending).then(done, done);
      });
    };
    this.closed = true;
    this.notify();
    const device = this.device;
    if (!device?.opened) {
      this.opened = false;
      return true;
    }
    // Cerrar el dispositivo aborta el transferIn pendiente del bucle de lectura.
    // No se repite device.close() mientras el anterior siga pendiente.
    const settle = async (promise, timeoutMs) => {
      let timer = null;
      try {
        return await Promise.race([
          Promise.resolve(promise).then(() => "ok", () => "error"),
          new Promise((resolve) => {
            timer = setTimeout(() => resolve("timeout"), timeoutMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    const closeDevice = () => {
      if (!this.deviceClosePromise) {
        this.deviceClosePromise = Promise.resolve().then(() => device.close());
        this.deviceClosePromise.then(() => {
          this.opened = Boolean(device.opened);
          this.notify();
        }, () => {});
      }
      return this.deviceClosePromise;
    };
    await settle(closeDevice(), 1000);
    await waitForReadLoop();
    for (let i = 0; i < 3; i += 1) {
      await attempt(() => device.releaseInterface(this.interfaceNumber), 400);
      if (!device.opened) {
        this.opened = false;
        this.notify();
        return true;
      }
      const outcome = await settle(closeDevice(), 1000);
      if (outcome === "error") this.deviceClosePromise = null;
      if (!device.opened) {
        this.opened = false;
        this.notify();
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    this.opened = Boolean(device.opened);
    this.notify();
    return !device.opened;
  }
}
  Fluke.modules["protocol/usb.js"] = { FTDI_VENDOR_ID, isWebUsbSupported, isFtdiDevice, getFtdiDevices, requestFtdiDevice, encodeBaudRate, UsbFtdiTransport };
})(window);
