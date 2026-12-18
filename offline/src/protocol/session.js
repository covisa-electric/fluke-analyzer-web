(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Identificación del instrumento y lectura de los bloques de muestras.

const { createError, sleep, concatBytes } = Fluke.modules["core/bytes.js"];
const { BAUDRATE, ACK, CR_BYTES, BLOCK_REQUEST } = Fluke.modules["protocol/link.js"];
const { readBlock } = Fluke.modules["protocol/transfer.js"];

async function identifyInstrument(link) {
  link.log("Handshake: ESC / sincronización");
  if (!(await link.attention(3, 1500))) {
    throw createError("InstrumentError",
      "El instrumento no responde ni al CR. Comprueba que el cable esté conectado " +
      "y pulsa una tecla del Fluke si acaba de fallar una descarga.");
  }

  // Power Log confirma la sincronización con un segundo CR antes de configurar.
  await link.write(CR_BYTES);
  const confirmation = await link.readSome(500);
  if (confirmation[0] !== ACK) {
    throw createError("InstrumentError", "El Fluke no confirmó la sincronización con el segundo CR.");
  }

  link.log(`Configurando el baudrate del instrumento (PC ${BAUDRATE})`);
  await link.command(`PC ${BAUDRATE}`, { endOnCr: 2 });

  let ident = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await link.query1("ID", true);
    link.log(`Identificación (${attempt + 1}/3): ${JSON.stringify(response)}`);
    ident = response || ident;
    if (attempt === 1) {
      // La captura USB de Power Log pulsa DTR/RTS entre ID #2 e ID #3.
      link.log("Pulso DTR/RTS como Power Log");
      await link.setSignals(false, false);
      await sleep(130, link.signal);
      await link.setSignals(true, true);
      await sleep(10, link.signal);
    }
  }
  return ident;
}

async function readSamples(link, expected, {
  onProgress = null,
  onCheckpoint = null,
  checkpointBytes = 2 * 1024 * 1024,
  checkpointMs = 15000,
} = {}) {
  const payloads = [];
  let received = 0;
  let blocks = 0;
  let errors = 0;
  let busy = 0;
  const started = Date.now();
  let lastCheckpointBytes = 0;
  let lastCheckpointReceived = -1;
  let lastCheckpointTime = started;

  const snapshot = (complete) => {
    const all = concatBytes(payloads);
    const trimmed = all.length > expected ? all.slice(0, expected) : all;
    return {
      samples: trimmed,
      received: trimmed.length,
      blocks,
      complete: complete || trimmed.length >= expected,
    };
  };

  while (received < expected) {
    link.checkAbort();
    let block = null;
    try {
      await link.write(BLOCK_REQUEST, { log: false });
      block = await readBlock(link);
      if (!block.crcOk) throw createError("IOError", "bloque con CRC incorrecto");
    } catch (error) {
      if (error.name === "BusyError") {
        busy += 1;
        if (busy >= 800) {
          link.log("  el instrumento lleva demasiado tiempo ocupado: se detiene");
          break;
        }
        await sleep(200, link.signal);
        continue;
      }
      if (error.name === "TimeoutError" || error.name === "IOError") {
        errors += 1;
        link.log(`  error de lectura (${errors}/5): ${error.message}`);
        if (errors >= 5) break;
        await link.resetInputBuffer();
        await link.attention(1, 200);
        continue;
      }
      throw error;
    }

    errors = 0;
    busy = 0;
    blocks += 1;
    payloads.push(block.payload);
    received += block.payload.length;

    if (blocks === 1 || blocks % 50 === 0) {
      const elapsed = Math.max(1e-6, (Date.now() - started) / 1000);
      const speed = received / elapsed / 1024;
      link.log(`  bloque ${String(blocks).padStart(5, " ")}  ${String(received).padStart(9, " ")} B  ` +
        `${(100 * Math.min(1, received / expected)).toFixed(1).padStart(5, " ")}%  ${speed.toFixed(1)} KB/s`);
    }
    if (onProgress) {
      onProgress({ received, expected, blocks, elapsedMs: Date.now() - started });
    }
    if (onCheckpoint && (
      received >= expected ||
      received - lastCheckpointBytes >= checkpointBytes ||
      Date.now() - lastCheckpointTime >= checkpointMs
    )) {
      lastCheckpointBytes = received;
      lastCheckpointReceived = received;
      lastCheckpointTime = Date.now();
      await onCheckpoint(snapshot(received >= expected));
    }
  }

  const all = concatBytes(payloads);
  const result = all.length > expected ? all.slice(0, expected) : all;
  if (onCheckpoint && result.length < expected && received > 0 &&
      lastCheckpointReceived !== received) {
    lastCheckpointReceived = received;
    await onCheckpoint({
      samples: result,
      received: result.length,
      blocks,
      complete: false,
    });
  }
  return result;
}
  Fluke.modules["protocol/session.js"] = { identifyInstrument, readSamples };
})(window);
