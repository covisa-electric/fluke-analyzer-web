(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Exportación de la sesión a CSV y TXT con los formatos de Power Log.

const { QUANTITIES, ANGLES, CHANNEL_BY_QUANTITY } = Fluke.modules["data/channels.js"];
const { iterateRows, formatDateDMY, formatTimeShort, formatTimeWithMs } = Fluke.modules["data/format.js"];
const { concatBytes } = Fluke.modules["core/bytes.js"];

// Formato f"{v:.3f}" de Python. toFixed(3) difiere solo en empates binarios
// exactos, que no aparecen en las muestras del equipo.
function fixed3(v) {
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
  if (Object.is(v, -0)) return "-0.000";
  return v.toFixed(3);
}

// Número con 3 decimales y sin cero inicial: 280.620, .620, -.000.
function format3(v) {
  const s = fixed3(v);
  if (s.startsWith("0.")) return s.slice(1);
  if (s.startsWith("-0.")) return `-${s.slice(2)}`;
  return s;
}

function writeCsv(table, samples) {
  const lines = [["Fecha", "Hora", ...table.channels.flatMap((c) =>
    [`${c.name} Mín.`, `${c.name} Med`, `${c.name} Máx.`])].map(csvField).join(",")];
  for (const row of iterateRows(table, samples)) {
    const fields = [formatDateDMY(row.time), formatTimeShort(row.time)];
    for (const terna of row.values) {
      for (const v of terna) fields.push(Number.isFinite(v) ? fixed3(v) : "");
    }
    lines.push(fields.map(csvField).join(","));
  }
  return concatBytes([Uint8Array.of(0xef, 0xbb, 0xbf), utf8Encode(`${lines.join("\r\n")}\r\n`)]);
}

const ZERO_TRIPLE = ".000\t.000\t.000";
const ZERO_ANGLES = `${new Array(200).fill(".000").join("\t")}\t`;

function writeTxt(table, samples) {
  const header = ["Fecha", "Hora"];
  for (const name of QUANTITIES) {
    header.push(`${name} Mín.`, `${name} Med`, `${name} Máx.`);
  }
  header.push(...ANGLES);
  header.push("");

  const lines = [header.join("\t")];

  for (const row of iterateRows(table, samples)) {
    const parts = [formatDateDMY(row.time), formatTimeWithMs(row.time)];
    for (let q = 0; q < 240; q += 1) {
      const c = CHANNEL_BY_QUANTITY[q];
      if (c === undefined) {
        parts.push(ZERO_TRIPLE);
        continue;
      }
      const [mn, md, mx] = row.values[c];
      if (q >= 44) {
        parts.push(`.000\t${format3(md)}\t.000`);
      } else {
        parts.push(`${format3(mn)}\t${format3(md)}\t${format3(mx)}`);
      }
    }
    parts.push(ZERO_ANGLES);
    lines.push(parts.join("\t"));
  }
  return cp1252Encode(lines.length === 1 ? `${lines[0]}\r\n` : lines.join("\r\n"));
}

function cp1252Encode(text) {
  // El encabezado y los valores solo usan Latin-1; charCodeAt basta.
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

function csvField(value) {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function utf8Encode(text) {
  return new TextEncoder().encode(text);
}
  Fluke.modules["data/export.js"] = { writeCsv, writeTxt };
})(window);
