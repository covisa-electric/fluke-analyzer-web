(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Protocolo de capturas de pantalla (FlukeView): GP lista las capturas;
// QP <timestamp> o QP 0 anuncia y entrega una imagen FBRLE2D por bloques.

const { createError, sleep, concatBytes, asciiBytes } = Fluke.modules["core/bytes.js"];
const { BLOCK_REQUEST } = Fluke.modules["protocol/link.js"];
const { readBlock } = Fluke.modules["protocol/transfer.js"];

const IMAGE_SIGNATURE = asciiBytes("FBRLE2D");

async function listScreenCaptures(link) {
  const lines = await link.command("GP", { idle: 250, overall: 5000 });
  if (!lines.length || !/^\d+$/.test(lines[0])) {
    throw createError("InstrumentError", "Respuesta GP inesperada al listar las capturas.");
  }
  const count = Number(lines[0]);
  const captures = lines.slice(1, 1 + count).map((line) => {
    const comma = line.indexOf(",");
    if (comma < 1) return null;
    return { selector: line.slice(0, comma).trim(), name: line.slice(comma + 1).trim() };
  }).filter(Boolean);
  if (captures.length !== count) throw createError("InstrumentError", "La lista GP contiene registros incompletos.");
  return captures;
}

async function downloadScreen(link, selector) {
  if (!/^(0|\d{14}\.\d{3})$/.test(String(selector))) {
    throw new TypeError("Selector de captura no válido.");
  }
  const response = await link.command(`QP ${selector}`, { idle: 250, overall: 5000 });
  const match = /^(\d+),$/.exec(response[0] || "");
  if (!match) throw createError("InstrumentError", `Respuesta QP inesperada para ${selector}.`);
  const expected = Number(match[1]);
  if (!Number.isSafeInteger(expected) || expected <= 0 || expected > 1_000_000) {
    throw createError("InstrumentError", `Tamaño de imagen no válido: ${match[1]}.`);
  }

  const chunks = [];
  let received = 0;
  let last = false;
  while (!last) {
    await link.write(BLOCK_REQUEST, { log: false });
    const block = await readBlock(link);
    if (!block.crcOk) throw createError("IOError", "CRC-16/XMODEM incorrecto en bloque de imagen.");
    chunks.push(block.payload);
    received += block.payload.length;
    if (received > expected) throw createError("IOError", "Los bloques exceden el tamaño anunciado por QP.");
    last = block.isLast;
  }
  if (received !== expected) throw createError("IOError", `Imagen incompleta: ${received} de ${expected} bytes.`);
  await link.write(BLOCK_REQUEST, { log: false }); // petición final sin respuesta
  await sleep(250, link.signal); // deja que el analizador procese el cierre antes del siguiente QP
  const raw = concatBytes(chunks);
  let offset = -1;
  outer: for (let i = 0; i <= raw.length - IMAGE_SIGNATURE.length; i += 1) {
    for (let j = 0; j < IMAGE_SIGNATURE.length; j += 1) if (raw[i + j] !== IMAGE_SIGNATURE[j]) continue outer;
    offset = i;
    break;
  }
  if (offset < 0) throw createError("InstrumentError", "No se encontró la firma FBRLE2D.");
  return raw.slice(offset, offset + expected);
}
  Fluke.modules["protocol/screens.js"] = { listScreenCaptures, downloadScreen };
})(window);
