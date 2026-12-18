(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Catálogo de canales, magnitudes y ángulos del Fluke 435.

const CHANNEL_BYTES = 8;

const PHASES_L = ["L1", "L2", "L3", "N"];
const PHASES_LN = ["L1N", "L2N", "L3N", "NG"];
const PHASES_TOT = ["L1N", "L2N", "L3N", "Total"];

// Cada grupo define la columna TXT y el canal fuente; los grupos con canal
// también definen el nombre CSV de ese canal.
const GROUPS = [
  ["Tensión", PHASES_LN, 0, 0], ["Corriente", PHASES_L, 4, 4],
  ["Corriente de Medio Ciclo A RMS", PHASES_L, 8, 52],
  ["Corriente de Pico", PHASES_L, 12, 20],
  ["Corriente Fundamental", PHASES_L, 16, 56],
  ["Corriente Factor de Cresta", PHASES_L, 20, 60],
  ["Potencia Activa", PHASES_TOT, 24, 8], ["VA full clásico", PHASES_TOT, 28, 12],
  ["VAR Clás.", PHASES_TOT, 32, 16], ["THD V", PHASES_LN, 36, null],
  ["THD A", PHASES_L, 40, 24],
  ...Array.from({ length: 49 }, (_, i) => {
    const arm = i + 2;
    return [`Armónicos Corriente${arm}`, PHASES_L, 44 + i * 4,
      arm <= 11 && arm % 2 ? 32 + ((arm - 3) / 2) * 4 : null];
  }),
];

const QUANTITIES = GROUPS.flatMap(([name, phases]) => phases.map((phase) => `${name} ${phase}`));
const ANGLES = Array.from({ length: 50 }, (_, i) => PHASES_LN.map((phase) =>
  `Ángulo de fase de armónicos de corriente${i + 1} ${phase}`)).flat();
const CHANNEL_NAMES = {};
const CHANNEL_BY_QUANTITY = new Array(240);
for (const [name, phases, quantity, channel] of GROUPS) {
  phases.forEach((phase, i) => {
    if (channel !== null) {
      CHANNEL_NAMES[channel + i] = `${name} ${phase}`;
      CHANNEL_BY_QUANTITY[quantity + i] = channel + i;
    }
  });
}
const channelName = (n) => CHANNEL_NAMES[n] ?? `Canal ${n + 1}`;
  Fluke.modules["data/channels.js"] = { CHANNEL_BYTES, QUANTITIES, ANGLES, CHANNEL_BY_QUANTITY, channelName };
})(window);
