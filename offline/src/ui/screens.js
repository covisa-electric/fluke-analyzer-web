(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Capturas de pantalla: listado, extracción y guardado en PNG.

const { createTransport } = Fluke.modules["protocol/ports.js"];
const { FlukeLink } = Fluke.modules["protocol/link.js"];
const { abortTransfer } = Fluke.modules["protocol/transfer.js"];
const { listScreenCaptures, downloadScreen } = Fluke.modules["protocol/screens.js"];
const { decodeScreenImage } = Fluke.modules["data/image.js"];
const { el, state } = Fluke.modules["ui/state.js"];
const { appendLog, refreshButtons } = Fluke.modules["ui/render.js"];

async function closeScreenLink() {
  const link = state.screenLink;
  state.screenLink = null;
  if (!link) return;
  const released = await link.close().catch(() => false);
  // Si el cierre normal no liberó el puerto, abortTransfer insiste con ESC/CR.
  if (!released) await abortTransfer(link).catch(() => false);
}

function screenFileName(capture) {
  const safe = (capture.name || "captura").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50) || "captura";
  return `${safe}_${capture.selector === "0" ? "actual" : capture.selector}.png`;
}

function renderScreenResults() {
  clearScreenResults();
  for (const item of state.screenResults) {
    const card = document.createElement("div");
    card.className = "screen-result";
    const image = document.createElement("img");
    image.alt = item.capture.name;
    image.src = URL.createObjectURL(new Blob([item.png], { type: "image/png" }));
    state.screenUrls.push(image.src);
    const caption = document.createElement("span");
    caption.textContent = item.capture.name;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary";
    button.textContent = "Guardar PNG";
    button.addEventListener("click", () => saveScreen(item));
    card.append(image, caption, button);
    el.screenResults.append(card);
  }
}

function clearScreenResults() {
  state.screenUrls.forEach(URL.revokeObjectURL);
  state.screenUrls = [];
  el.screenResults.replaceChildren();
}

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function saveScreen(item) {
  downloadBlob(screenFileName(item.capture), new Blob([item.png], { type: "image/png" }));
}

async function withScreenLink(work) {
  if (!state.port || state.screenBusy || state.ui === "downloading") return;
  state.screenBusy = true;
  refreshButtons();
  let link = state.screenLink;
  try {
    if (!link) {
      link = new FlukeLink(createTransport(state.port), { onLog: appendLog });
      await link.open();
      state.screenLink = link;
    }
    await work(link);
  } catch (error) {
    if (link) await abortTransfer(link).catch(() => false);
    state.screenLink = null;
    el.screenStatus.textContent = `No se pudieron extraer las capturas: ${error?.message || error}`;
    appendLog(`Capturas de pantalla: ${error?.stack || error}`);
  } finally {
    state.screenBusy = false;
    refreshButtons();
  }
}

async function listScreens() {
  await withScreenLink(async (link) => {
    el.screenStatus.textContent = "Consultando capturas guardadas…";
    const captures = await listScreenCaptures(link);
    state.screenCaptures = captures;
    el.screenSelect.replaceChildren(new Option("Elegir captura…", ""));
    captures.forEach((capture) => el.screenSelect.add(new Option(capture.name, capture.selector)));
    el.screenStatus.textContent = `${captures.length} capturas guardadas disponibles. Conexión lista para extraer.`;
  });
}

async function extractScreens(items) {
  state.screenResults = [];
  clearScreenResults();
  await withScreenLink(async (link) => {
    const results = [];
    for (let i = 0; i < items.length; i += 1) {
      const capture = items[i];
      el.screenStatus.textContent = `Extrayendo ${i + 1} de ${items.length}: ${capture.name}…`;
      const payload = await downloadScreen(link, capture.selector);
      const png = await decodeScreenImage(payload);
      results.push({ capture, png });
      state.screenResults = [...results];
      renderScreenResults();
    }
    el.screenStatus.textContent = `${results.length} imagen${results.length === 1 ? "" : "es"} extraída${results.length === 1 ? "" : "s"}. Use Guardar PNG debajo de cada vista. Conexión mantenida para permitir otra extracción.`;
  });
}

async function extractCurrentScreen() {
  await extractScreens([{ selector: "0", name: "Pantalla actual" }]);
}

async function extractAllScreens() {
  // FlukeView solicita primero la pantalla actual y después las guardadas.
  const all = [{ selector: "0", name: "Pantalla actual" }, ...state.screenCaptures];
  await extractScreens(all);
}
  Fluke.modules["ui/screens.js"] = { closeScreenLink, clearScreenResults, downloadBlob, listScreens, extractScreens, extractCurrentScreen, extractAllScreens };
})(window);
