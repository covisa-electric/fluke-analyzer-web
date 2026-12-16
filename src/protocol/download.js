// Secuencia completa de descarga de una sesión guardada en el Fluke.

import { createError, sleep } from "../core/bytes.js";
import { BLOCK_REQUEST } from "./link.js";
import { readBlock } from "./transfer.js";
import { readSamples } from "./session.js";
import { CHANNEL_BYTES } from "../data/channels.js";
import { parseMetadata, prepareTable } from "../data/format.js";

async function downloadSession(link, { onStage = null, onProgress = null } = {}) {
  onStage?.("setup");
  // Reproducir la secuencia y el ritmo TX observados en Power Log.
  const setup1 = await link.command("GS", { endOnCr: 4 });
  link.log(`Setup: ${JSON.stringify(setup1)}`);
  const setup2 = await link.command("GS", { endOnCr: 4 });
  link.log(`Setup repetido: ${JSON.stringify(setup2)}`);

  let mode = await link.query1("IM", true);
  link.log(`Modo: ${JSON.stringify(mode)}`);
  if (!(await link.attention(1, 300))) {
    throw createError("InstrumentError", "No se pudo resincronizar tras consultar IM.");
  }
  await sleep(650, link.signal);
  mode = await link.query1("IM", true);
  link.log(`Modo confirmado: ${JSON.stringify(mode)}`);

  await link.query1("IS", true);
  const setup3 = await link.command("GS", { endOnCr: 4 });
  link.log(`Setup confirmado: ${JSON.stringify(setup3)}`);
  mode = await link.query1("IM", true);
  link.log(`Modo previo a descarga: ${JSON.stringify(mode)}`);

  link.log(`Configuración: ${JSON.stringify(await link.query1("GC", true))}`);

  onStage?.("size");
  const total = await link.queryInt("QS 0", true);
  link.log(`QS 0 -> ${total} bytes de payload`);
  if (total === null) {
    throw createError("InstrumentError",
      "El instrumento no contestó a 'QS 0'. Comprueba que la pantalla del " +
      "Fluke esté encendida, en modo LOGGER, y que no esté ocupado (cierra " +
      "Power Log si lo tienes abierto).");
  }
  if ((mode || "").trim().toUpperCase() !== "LOGGER") {
    throw createError("InstrumentError",
      `La consulta serial IM respondió ${JSON.stringify(mode)}, no 'LOGGER'. No se solicitó ningún bloque. ` +
      "Abre la sesión guardada desde MEMORY hasta ver sus datos y vuelve a identificar. " +
      "El texto de la pantalla por sí solo no confirma el estado que reporta el puerto.");
  }
  if (total === 0) {
    throw createError("InstrumentError",
      "El instrumento dice que no hay nada que descargar (QS 0 = 0). " +
      "En el Fluke pulsa MEMORY y abre la sesión guardada ('LOGGING DATA ...') " +
      "hasta ver su gráfica; entonces IM debe contestar LOGGER y QS 0 un " +
      "tamaño de varios MB. Vuelve a lanzar la descarga.");
  }

  onStage?.("header");
  // La primera sección es la cabecera de la sesión, fuera del total de QS 0.
  let header = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await link.write(BLOCK_REQUEST, { log: false });
      header = await readBlock(link);
      break;
    } catch (error) {
      if (error.name === "BusyError") {
        await sleep(300, link.signal); // ocupado: solo hay que esperar
      } else if (error.name === "TimeoutError" || error.name === "IOError") {
        link.log(`  sin respuesta al primer bloque (${attempt + 1}/2): ${error.message}`);
        if (attempt === 0) {
          // Una sola resincronización: repetir ESC puede dejar mudo al medidor.
          if (!(await link.attention(1, 300))) break;
        }
      } else {
        throw error;
      }
    }
  }
  if (!header) {
    throw createError("InstrumentError",
      "El Fluke confirmó IM=LOGGER y QS 0 > 0, pero no respondió al primer bloque. " +
      "Si la medición sigue registrando, detenla y espera a que termine antes de descargar. " +
      "Si ya terminó, despiértalo, reconecta el cable, cierra Power Log y vuelve a identificar.");
  }
  link.log(`Cabecera de la sesión: ${header.length} B`);

  const meta = parseMetadata(header.payload);
  const expected = (Number(meta.intervals) || 0) * (Number(meta.channels) || 0) * CHANNEL_BYTES;
  if (!header.crcOk || expected <= 0) {
    throw createError("InstrumentError", "La cabecera llegó dañada; vuelve a ejecutar.");
  }

  onStage?.("samples");
  const samples = await readSamples(link, expected, { onProgress });

  // Si se agotaron los reintentos, no se envía IM sobre una transferencia
  // abierta: la interfaz aborta con ESC antes de cerrar.
  if (samples.length >= expected) {
    onStage?.("close");
    link.log("Cierre: IM");
    await link.command("IM");
  }

  const table = prepareTable(meta, samples);
  if (!table.intervals) {
    throw createError("InstrumentError", "No llegaron muestras; no se generó el CSV.");
  }

  onStage?.("done");
  return {
    samples,
    expected,
    table,
    incomplete: samples.length < expected,
  };
}

export { downloadSession };
