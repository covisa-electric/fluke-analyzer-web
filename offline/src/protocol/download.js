(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Secuencia completa de descarga de una sesión guardada en el Fluke.

const { createError, sleep } = Fluke.modules["core/bytes.js"];
const { BLOCK_REQUEST } = Fluke.modules["protocol/link.js"];
const { readBlock } = Fluke.modules["protocol/transfer.js"];
const { readSamples } = Fluke.modules["protocol/session.js"];
const { CHANNEL_BYTES } = Fluke.modules["data/channels.js"];
const { parseMetadata, prepareTable } = Fluke.modules["data/format.js"];
const { sessionKey, resultFromCheckpoint, defaultCheckpointStore } = Fluke.modules["data/checkpoint.js"];

async function loadCached(cache, link) {
  try {
    return await cache.load();
  } catch (error) {
    link.log(`  !! no se pudo leer la caché: ${error?.message || error}`);
    return null;
  }
}

async function saveCached(cache, record, link) {
  try {
    return (await cache.save(record)) !== false;
  } catch (error) {
    link.log(`  !! no se pudo guardar el punto de control: ${error?.message || error}`);
    return false;
  }
}

async function clearCached(cache, link) {
  try {
    await cache.clear();
  } catch (error) {
    link.log(`  !! no se pudo limpiar la caché: ${error?.message || error}`);
  }
}

async function downloadSession(link, {
  onStage = null,
  onProgress = null,
  onSession = null,
  ident = "",
  cache = defaultCheckpointStore,
} = {}) {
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

  // La identidad de la sesión se puede comprobar antes de pedir el primer
  // bloque: si ya está completa en caché no hace falta iniciar la transferencia.
  const key = sessionKey({ ident, setup: setup3, qsTotal: total });
  onSession?.(key);
  let cached = await loadCached(cache, link);
  if (cached && cached.key !== key) {
    await clearCached(cache, link);
    cached = null;
  }
  if (cached?.complete) {
    const cachedResult = resultFromCheckpoint(cached);
    if (cachedResult) {
      link.log(`Descarga completa en caché: ${cachedResult.samples.length} B; no se piden bloques.`);
      onStage?.("samples");
      onProgress?.({
        received: cachedResult.expected,
        expected: cachedResult.expected,
        blocks: cached.blocks || 0,
        elapsedMs: 0,
      });
      onStage?.("close");
      link.log("Cierre: IM");
      let needsAbort = false;
      try {
        const reply = await link.command("IM");
        if (reply.length) {
          link.log(`Cierre confirmado: ${JSON.stringify(reply)}`);
        } else {
          link.log("  !! el instrumento no confirmó el cierre IM; se cerrará con ESC.");
          needsAbort = true;
        }
      } catch (error) {
        if (error?.name === "CancelledError" || error?.name === "AbortError") throw error;
        link.log(`  !! cierre IM no confirmado (${error?.message || error}); ` +
          "la descarga en caché se conserva.");
        needsAbort = true;
      }
      onStage?.("done");
      return { ...cachedResult, needsAbort };
    }
    link.log("  la caché completa está dañada; se descarta y se vuelve a descargar.");
    await clearCached(cache, link);
    cached = null;
  }
  if (cached) {
    link.log(`Punto de control parcial en caché (${cached.samples.length} B): ` +
      "el Fluke no permite reanudar a mitad de transferencia; se relee desde el primer bloque.");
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

  const cacheBase = {
    key,
    ident,
    qsTotal: total,
    setup: setup3,
    header: header.payload,
    expected,
  };
  // Si la caché parcial anterior es de esta misma sesión y llegó más lejos,
  // no la pisamos con un intento nuevo que falle antes.
  let bestReceived = cached && cached.expected === expected ? cached.samples.length : 0;

  onStage?.("samples");
  const samples = await readSamples(link, expected, {
    onProgress,
    onCheckpoint: async (snapshot) => {
      if (!snapshot.complete && snapshot.received < bestReceived) return;
      bestReceived = Math.max(bestReceived, snapshot.received);
      await saveCached(cache, {
        ...cacheBase,
        samples: snapshot.samples,
        received: snapshot.received,
        blocks: snapshot.blocks,
        complete: snapshot.complete,
        updatedAt: Date.now(),
      }, link);
    },
  });

  const complete = samples.length >= expected;
  let needsAbort = !complete;

  // Si se agotaron los reintentos, no se envía IM sobre una transferencia
  // abierta: la interfaz aborta con ESC antes de cerrar.
  if (complete) {
    onStage?.("close");
    link.log("Cierre: IM");
    try {
      const reply = await link.command("IM");
      if (reply.length) {
        link.log(`Cierre confirmado: ${JSON.stringify(reply)}`);
      } else {
        link.log("  !! el instrumento no confirmó el cierre IM; se cerrará con ESC.");
        needsAbort = true;
      }
    } catch (error) {
      if (error?.name === "CancelledError" || error?.name === "AbortError") throw error;
      link.log(`  !! cierre IM no confirmado (${error?.message || error}); ` +
        "los datos completos ya están guardados y se conservan.");
      needsAbort = true;
    }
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
    incomplete: !complete,
    needsAbort,
    fromCache: false,
  };
}
  Fluke.modules["protocol/download.js"] = { downloadSession };
})(window);
