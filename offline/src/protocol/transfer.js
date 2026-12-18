(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Lectura de bloques con resincronización y cancelación de transferencias.

const { createError, concatBytes } = Fluke.modules["core/bytes.js"];
const { CR, ACK, NAK, FLAG_LAST, BLOCK_PREFIX, CR_BYTES, ESC_BYTES, MAX_READ, crc16Xmodem } = Fluke.modules["protocol/link.js"];

const IM_CR_BYTES = Uint8Array.of(0x49, 0x4d, CR);

async function readBlock(link, maxScan = 1 << 18) {
  const window = [];
  let readCount = 0;
  let found = false;

  for (let i = 0; i < maxScan; i += 1) {
    const b = (await link.readExact(1))[0];
    window.push(b);
    if (window.length > BLOCK_PREFIX.length) window.shift();
    readCount += 1;

    if (window.length === BLOCK_PREFIX.length &&
        window.every((b, i) => b === BLOCK_PREFIX[i])) {
      found = true;
      break;
    }
    if (readCount === 1 && b === NAK) {
      throw createError("BusyError", "respuesta '1' (ocupado)");
    }
  }
  if (!found) throw createError("IOError", "no se encontró el prefijo de bloque '0\\r#0'");
  if (readCount > BLOCK_PREFIX.length) {
    link.log(`  resync: se descartaron ${readCount - BLOCK_PREFIX.length} bytes`);
  }

  const header = await link.readExact(3); // flag + longitud
  const flag = header[0];
  const length = (header[1] << 8) | header[2];
  const payload = await link.readExact(length);
  const crcBytes = await link.readExact(2);
  const crc = (crcBytes[0] << 8) | crcBytes[1];
  const closing = (await link.readExact(1))[0];

  const crcOk = crc16Xmodem(concatBytes([header, payload])) === crc;
  if (!crcOk) link.log(`  !! CRC incorrecto (recibido 0x${crc.toString(16).toUpperCase().padStart(4, "0")})`);
  if (closing !== CR) throw createError("IOError", `se esperaba CR de cierre, llegó ${closing}`);
  return { flag, length, payload, crc, crcOk, isLast: (flag & FLAG_LAST) !== 0 };
}

// Aborta una transferencia en curso y libera el puerto. Un solo ESC: el
// script original documenta que encadenarlos deja mudo al medidor. Tras el
// ESC se espera la respuesta (1 = ocupado) y se sincroniza con CR hasta 0.
async function readBurst(transport, timeoutMs) {
  let all = new Uint8Array(0);
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    let chunk;
    try {
      chunk = await transport.readUpTo(MAX_READ, end - Date.now());
    } catch {
      break;
    }
    if (!chunk.length) break;
    all = concatBytes([all, chunk]);
  }
  return all;
}

async function abortTransfer(link) {
  const transport = link.transport;
  if (!transport?.opened) return true;

  const timeout = (action, timeoutMs) => {
    let timer = null;
    return Promise.race([
      Promise.resolve().then(() => action?.()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  };
  const send = async (bytes) => {
    try {
      await timeout(() => transport.write(bytes), 400);
      return true;
    } catch {
      // El puerto pudo perderse antes de cancelar o no aceptar escritura.
      return false;
    }
  };
  const reset = async () => {
    try {
      await timeout(() => transport.resetInputBuffer?.(), 200);
    } catch {
      // Sin cola de entrada que limpiar.
    }
  };

  try {
    await reset();
    await send(ESC_BYTES);
    let reply = await readBurst(transport, 400);
    // El CR sí es seguro de repetir; nunca se encadena un segundo ESC.
    // Solo cuenta como sincronización la respuesta exacta "0\r": un bloque
    // también empieza por "0\r" y no debe confundirse con el prompt.
    const isSyncReply = (bytes) =>
      bytes.length === 2 && bytes[0] === ACK && bytes[1] === CR;
    let synced = isSyncReply(reply);
    for (let attempt = 0; !synced && attempt < 4; attempt += 1) {
      await reset();
      await send(CR_BYTES);
      reply = await readBurst(transport, 500);
      synced = isSyncReply(reply);
      if (!synced) await new Promise((resolve) => setTimeout(resolve, 150));
    }

    // Con el enlace sincronizado se cierra la sesión como en una descarga normal.
    if (synced) {
      await send(IM_CR_BYTES);
      await readBurst(transport, 300);
    }
  } catch {
    // La resincronización no debe impedir que se cierre el puerto.
  }

  // El resultado refleja el cierre real del transporte, no la respuesta ACK.
  let closed = false;
  try {
    closed = (await link.close()) !== false;
  } catch {
    // El cierre no debe ocultar el resultado.
  }
  return closed;
}
  Fluke.modules["protocol/transfer.js"] = { readBlock, abortTransfer };
})(window);
