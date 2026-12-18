(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Estado compartido, referencias del DOM y disponibilidad del transporte.

const { transportMode, transportReady } = Fluke.modules["protocol/ports.js"];

const el = Object.fromEntries(
  [...document.querySelectorAll("[id]")].map((node) => [node.id, node]),
);

const state = {
  ui: "idle", // idle | downloading | done | error | cancelled
  ports: [],
  port: null,
  transport: null,
  opened: false,
  ident: "",
  result: null,
  controller: null,
  wakeLock: null,
  logLines: [],
  lastProgressPaint: 0,
  screenCaptures: [],
  screenResults: [],
  screenBusy: false,
  screenLink: null,
  screenUrls: [],
};
  Fluke.modules["ui/state.js"] = { el, state, transportMode, transportReady };
})(window);
