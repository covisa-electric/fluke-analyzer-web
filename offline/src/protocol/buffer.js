(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Cola de bytes y esperas compartidas por los transportes serie (Web Serial y
// WebUSB). Entrega los datos al FlukeLink sin suponer que cada chunk del
// navegador coincida con una respuesta del instrumento.

const { createError } = Fluke.modules["core/bytes.js"];

class BufferedTransport {
  constructor() {
    this.queue = [];
    this.queueLength = 0;
    this.waiters = new Set();
    this.error = null;
    this.closed = false;
    this.opened = false;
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
}
  Fluke.modules["protocol/buffer.js"] = { BufferedTransport };
})(window);
