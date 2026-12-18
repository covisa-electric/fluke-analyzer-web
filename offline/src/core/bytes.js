(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Utilidades binarias y de espera compartidas por el protocolo y el formato.

const createError = (name, message) => Object.assign(new Error(message), { name });

function sleep(ms, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createError("CancelledError", "Descarga cancelada"));
      return;
    }
    let timer = null;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      reject(createError("CancelledError", "Descarga cancelada"));
    };
    const onTimer = () => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    timer = setTimeout(onTimer, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function asciiBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function decodeLatin1(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

function concatBytes(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}
  Fluke.modules["core/bytes.js"] = { createError, sleep, asciiBytes, decodeLatin1, concatBytes };
})(window);
