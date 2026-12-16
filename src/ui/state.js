// Estado compartido, referencias del DOM y detección de Web Serial.

import { isWebSerialSupported } from "../protocol/serial.js";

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

const webSerialReady = isWebSerialSupported();

export { el, state, webSerialReady };
