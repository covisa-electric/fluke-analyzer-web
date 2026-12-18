(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Transporte Web Serial. Entrega bytes al FlukeLink sin suponer que cada
// chunk del navegador coincida con una respuesta del instrumento.

const { BufferedTransport } = Fluke.modules["protocol/buffer.js"];

function isWebSerialSupported() {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

function requestSerialPort() {
  // Debe llamarse directamente desde un manejador de clic.
  return navigator.serial.requestPort();
}

class SerialTransport extends BufferedTransport {
  constructor(port) {
    super();
    this.port = port;
    this.reader = null;
    this.writer = null;
    this.readLoopPromise = null;
    this.portClosePromise = null;
  }

  async open() {
    await this.port.open({
      baudRate: 57600,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
      flowControl: "none",
    });
    this.opened = true;
    if (!this.port.readable || !this.port.writable) {
      throw new Error("El puerto se abrió pero no expone lectura/escritura.");
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.readLoopPromise = this.readLoop();
  }

  async readLoop() {
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length) this.push(value);
      }
    } catch (error) {
      // Al cerrar nosotros mismos, reader.cancel() produce AbortError.
      if (error?.name !== "AbortError") this.error = error;
    } finally {
      this.closed = true;
      this.notify();
    }
  }

  async write(bytes) {
    await this.writer.write(bytes);
    await this.writer.ready;
  }

  async setSignals({ dataTerminalReady, requestToSend }) {
    await this.port.setSignals({ dataTerminalReady, requestToSend });
  }

  async close() {
    // Ningún paso puede bloquear el cierre: si cancelar la lectura o cerrar
    // el writer se queda esperando, se abandona y se sueltan los locks.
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
        // El recurso pudo cerrarse antes o no responder.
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
    const releaseStreams = async () => {
      await attempt(() => this.reader?.cancel(), 600);
      // Esperar a que termine el bucle de lectura evita soltar locks con una
      // lectura aún pendiente y que port.close() se rechace.
      await waitForReadLoop();
      if (!(await attempt(() => this.writer?.close(), 400))) {
        await attempt(() => this.writer?.abort?.(), 400);
      }
      // Cada lock se suelta por separado: si uno falla, el otro no debe quedar
      // retenido o port.close() se rechaza y el puerto sigue ocupado.
      await attempt(() => this.reader?.releaseLock(), 200);
      await attempt(() => this.writer?.releaseLock(), 200);
    };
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
    await releaseStreams();
    this.closed = true;
    this.notify();
    for (let i = 0; i < 3; i += 1) {
      // No se lanza otro port.close() mientras el anterior siga pendiente:
      // en Web Serial una segunda llamada puede rechazarse y dejar el puerto
      // atado aunque el primer cierre termine bien.
      if (!this.portClosePromise) {
        this.portClosePromise = Promise.resolve().then(() => this.port.close());
        this.portClosePromise.then(() => {
          this.opened = false;
          this.reader = null;
          this.writer = null;
          this.notify();
        }, () => {});
      }
      const outcome = await settle(this.portClosePromise, 1000);
      if (outcome === "ok") {
        this.opened = false;
        this.reader = null;
        this.writer = null;
        return true;
      }
      if (outcome === "error") {
        this.portClosePromise = null;
        // Si el puerto seguía retenido por un lock, reintentar soltarlo antes
        // de volver a cerrar. Se conservan reader/writer para poder reintentar.
        await releaseStreams();
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
    }
    return !this.opened;
  }
}
  Fluke.modules["protocol/serial.js"] = { isWebSerialSupported, requestSerialPort, SerialTransport };
})(window);
