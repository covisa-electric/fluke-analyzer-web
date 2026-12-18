(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Enlace serie de bajo nivel con el Fluke 435: comandos, consultas y lectura.

const { createError, sleep, asciiBytes, decodeLatin1, concatBytes } = Fluke.modules["core/bytes.js"];

const BAUDRATE = 57600;
const CR = 0x0d;
const ESC = 0x1b;
const ACK = 0x30;
const NAK = 0x31;
const FLAG_LAST = 0x01;
const BLOCK_PREFIX = Uint8Array.of(0x30, 0x0d, 0x23, 0x30); // "0\r#0"
const CRC_INIT = 0x0000;
const IDLE_GAP_MS = 150;
const IO_TIMEOUT_MS = 20000;

const CR_BYTES = Uint8Array.of(CR);
const ESC_BYTES = Uint8Array.of(ESC);
const BLOCK_REQUEST = Uint8Array.of(ACK, CR);
const MAX_READ = 1 << 16;

function crc16Xmodem(data) {
  let crc = CRC_INIT;
  for (const b of data) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

class FlukeLink {
  constructor(transport, { timeoutMs = IO_TIMEOUT_MS, signal = null, onLog = null } = {}) {
    this.transport = transport;
    this.timeoutMs = timeoutMs;
    this.signal = signal;
    this.onLog = onLog;
  }

  log(message) {
    if (this.onLog) this.onLog(message);
  }

  checkAbort() {
    if (this.signal?.aborted) throw createError("CancelledError", "Descarga cancelada");
  }

  async open() {
    await this.transport.open();
    await this.setSignals(true, true);
    await sleep(50, this.signal);
    await this.resetInputBuffer();
    this.log(`Puerto abierto a ${BAUDRATE} 8N1  DTR=1 RTS=1`);
  }

  async close() {
    // Bajar DTR/RTS es solo cortesía: si el puerto no responde, se corta la
    // espera para no impedir que se cierre el transporte.
    try {
      let timer = null;
      await Promise.race([
        this.setSignals(false, false),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("timeout")), 250);
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
      await sleep(50);
    } catch {
      // El cierre no debe fallar por los signals.
    }
    let released = false;
    try {
      // Suelta reader, writer y puerto: el analizador puede volver a usarse.
      released = (await this.transport.close()) !== false;
    } catch {
      released = false;
    }
    this.log(released ? "Puerto serie liberado" : "  !! no se pudo liberar el puerto serie");
    return released;
  }

  async setSignals(dataTerminalReady, requestToSend) {
    await this.transport.setSignals({ dataTerminalReady, requestToSend });
  }

  async resetInputBuffer() {
    await this.transport.resetInputBuffer();
  }

  async write(data, { log = true } = {}) {
    this.checkAbort();
    const bytes = typeof data === "string" ? asciiBytes(data) : data;
    await this.transport.write(bytes);
    if (log) {
      const text = decodeLatin1(bytes);
      const shown = /^[\x20-\x7e]*$/.test(text)
        ? JSON.stringify(text)
        : `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
      this.log(`TX ${shown}`);
    }
  }

  // Lee lo que llegue, esperando como mucho timeoutMs. Tras el primer byte
  // drena la ráfaga hasta 15 ms de silencio, como in_waiting en pyserial.
  async readSome(timeoutMs) {
    this.checkAbort();
    const first = await this.transport.readUpTo(MAX_READ, timeoutMs, this.signal);
    if (!first.length) return first;

    const parts = [first];
    let silence = Date.now() + 15;
    for (;;) {
      const remaining = silence - Date.now();
      if (remaining <= 0) break;
      const more = await this.transport.readUpTo(MAX_READ, remaining, this.signal);
      if (!more.length) break;
      parts.push(more);
      silence = Date.now() + 15;
    }
    return concatBytes(parts);
  }

  // Lee exactamente n bytes o lanza TimeoutError.
  async readExact(n) {
    const buf = new Uint8Array(n);
    let off = 0;
    const limit = Date.now() + this.timeoutMs + n * 5;
    while (off < n) {
      this.checkAbort();
      const remaining = limit - Date.now();
      if (remaining <= 0) {
        throw createError("TimeoutError", `timeout esperando ${n} B (recibidos ${off} de ${n})`);
      }
      const chunk = await this.transport.readUpTo(n - off, remaining, this.signal);
      if (chunk.length) {
        buf.set(chunk, off);
        off += chunk.length;
      }
    }
    return buf;
  }

  async attention(attempts = 3, waitMs = 400) {
    for (let i = 0; i < attempts; i += 1) {
      await this.resetInputBuffer();
      await this.write(ESC_BYTES); // aborta una respuesta en curso
      await sleep(120, this.signal);
      let r = await this.readSome(250);
      if (r[0] === ACK) return true;
      if (r[0] !== NAK) {
        // Libre: el CR da la sincronización.
        await this.write(CR_BYTES);
        r = await this.readSome(500);
        if (r[0] === ACK) return true;
        if (r[0] !== NAK) {
          await sleep(waitMs, this.signal);
          continue;
        }
      }
      // Ocupado: poll con CR hasta que quede libre.
      for (let j = 0; j < 30; j += 1) {
        await sleep(200, this.signal);
        await this.resetInputBuffer();
        await this.write(CR_BYTES);
        r = await this.readSome(500);
        if (r[0] === ACK) return true;
      }
      await sleep(waitMs, this.signal);
    }
    return false;
  }

  async command(cmd, { idle = IDLE_GAP_MS, overall = 15000, endOnCr = null } = {}) {
    const cmdBytes = typeof cmd === "string" ? asciiBytes(cmd) : cmd;
    await this.resetInputBuffer();
    await this.write(concatBytes([cmdBytes, CR_BYTES]));

    let all = new Uint8Array(0);
    const end = Date.now() + overall;
    let last = Date.now();

    while (Date.now() < end) {
      this.checkAbort();
      const chunk = await this.readSome(50);
      if (chunk.length) {
        all = concatBytes([all, chunk]);
        last = Date.now();
        // QS 0 tiene una respuesta de dos líneas terminadas en CR.
        if (endOnCr !== null) {
          const crs = all.reduce((n, b) => n + (b === CR ? 1 : 0), 0);
          if (all[0] !== ACK && crs > 0) break;
          if (crs >= endOnCr) break;
        }
      } else if (all.length && Date.now() - last >= idle) {
        break;
      }
    }

    if (!all.length) return [];
    if (all[0] !== ACK) {
      this.log(`  !! estado inesperado ${decodeLatin1(all.subarray(0, 1))} para ${JSON.stringify(cmd)}`);
      return [];
    }

    const parts = decodeLatin1(all.subarray(1)).split("\r");
    while (parts.length && parts[parts.length - 1] === "") parts.pop();
    if (parts.length && parts[0] === "") parts.shift();
    return parts;
  }

  async query1(cmd, immediate = false) {
    const r = await this.command(cmd, { endOnCr: immediate ? 2 : null });
    return r[0] ?? "";
  }

  async queryInt(cmd, immediate = false) {
    const r = await this.command(cmd, { endOnCr: immediate ? 2 : null });
    if (!r.length) return null;
    const text = r[0].trim();
    return /^[+-]?\d+$/.test(text) ? Number(text) : null;
  }
}
  Fluke.modules["protocol/link.js"] = { BAUDRATE, CR, ESC, ACK, NAK, FLAG_LAST, BLOCK_PREFIX, CR_BYTES, ESC_BYTES, BLOCK_REQUEST, MAX_READ, crc16Xmodem, FlukeLink };
})(window);
