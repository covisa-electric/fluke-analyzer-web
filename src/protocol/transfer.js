// Lectura de bloques con resincronización y cancelación de transferencias.

import { createError, concatBytes } from "../core/bytes.js";
import {
  CR,
  ACK,
  NAK,
  FLAG_LAST,
  BLOCK_PREFIX,
  CR_BYTES,
  ESC_BYTES,
  MAX_READ,
  crc16Xmodem,
} from "./link.js";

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
// script original documenta que encadenarlos deja mudo al medidor.
async function abortTransfer(link) {
  const transport = link.transport;
  const send = async (bytes) => {
    try {
      await transport.write(bytes);
    } catch {
      // El puerto pudo perderse antes de cancelar.
    }
  };

  try {
    await transport.resetInputBuffer?.();
  } catch {
    // Sin cola de entrada que limpiar.
  }
  await send(ESC_BYTES);
  await new Promise((resolve) => setTimeout(resolve, 150));
  try {
    await transport.resetInputBuffer?.();
  } catch {
    // Sin cola de entrada que limpiar.
  }
  await send(CR_BYTES);

  let reply = new Uint8Array(0);
  const end = Date.now() + 1000;
  while (Date.now() < end) {
    let chunk;
    try {
      chunk = await transport.readUpTo(MAX_READ, end - Date.now());
    } catch {
      break;
    }
    if (!chunk.length) break;
    reply = concatBytes([reply, chunk]);
    if (reply[0] === ACK) break;
  }

  // Solo tras el ESC + CR se bajan señales y se cierran reader/writer/puerto.
  let closed = false;
  try {
    closed = (await link.close()) !== false;
  } catch {
    // El cierre no debe ocultar el resultado.
  }
  return reply[0] === ACK && closed;
}

export { readBlock, abortTransfer };
