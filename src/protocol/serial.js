// Transporte Web Serial. Entrega bytes al FlukeLink sin suponer que cada
// chunk del navegador coincida con una respuesta del instrumento.

import { createError } from "../core/bytes.js";

function isWebSerialSupported() {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

function requestSerialPort() {
  // Debe llamarse directamente desde un manejador de clic.
  return navigator.serial.requestPort();
}

class SerialTransport {
  constructor(port) {
    this.port = port;
    this.reader = null;
    this.writer = null;
    this.readLoopPromise = null;
    this.queue = [];
    this.queueLength = 0;
    this.waiters = new Set();
    this.error = null;
    this.closed = false;
    this.opened = false;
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

  push(chunk) {
    // Copia el chunk: el navegador puede reutilizar su buffer interno.
    const copy = chunk.slice();
    this.queue.push(copy);
    this.queueLength += copy.length;
    this.notify();
  }

  notify() {
    for (const wake of [...this.waiters]) wake();
  }

  waitForData(timeoutMs, signal) {
    if (this.queueLength > 0) return Promise.resolve();
    if (this.error) return Promise.reject(this.error);
    if (this.closed) return Promise.resolve();
    if (timeoutMs <= 0) return Promise.resolve();

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(createError("CancelledError", "Descarga cancelada"));
        return;
      }
      let settled = false;
      let timer = null;
      const cleanup = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.waiters.delete(onData);
        signal?.removeEventListener("abort", onAbort);
      };
      const finish = () => {
        cleanup();
        resolve();
      };
      const onData = () => finish();
      const onAbort = () => {
        cleanup();
        reject(createError("CancelledError", "Descarga cancelada"));
      };
      timer = setTimeout(finish, timeoutMs);
      this.waiters.add(onData);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  async readUpTo(max, timeoutMs, signal) {
    await this.waitForData(timeoutMs, signal);
    if (this.error) throw this.error;
    if (this.queueLength === 0) return new Uint8Array(0);
    return this.take(max);
  }

  take(max) {
    const count = Math.min(max, this.queueLength);
    const out = new Uint8Array(count);
    let off = 0;
    while (off < count) {
      const head = this.queue[0];
      const n = Math.min(count - off, head.length);
      out.set(head.subarray(0, n), off);
      off += n;
      if (n === head.length) this.queue.shift();
      else this.queue[0] = head.subarray(n);
    }
    this.queueLength -= count;
    return out;
  }

  async resetInputBuffer() {
    this.queue = [];
    this.queueLength = 0;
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
    await attempt(() => this.reader?.cancel(), 400);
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
    this.reader = null;
    this.writer = null;
    this.closed = true;
    this.notify();
    for (let i = 0; i < 3; i += 1) {
      if (await attempt(() => this.port.close(), 600)) {
        this.opened = false;
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    return !this.opened;
  }
}

export { isWebSerialSupported, requestSerialPort, SerialTransport };
