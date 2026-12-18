(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
// Metadatos de la sesión, construcción de la tabla e iteración de filas.

const { CHANNEL_BYTES, channelName } = Fluke.modules["data/channels.js"];

const DECODER = new TextDecoder("latin1");

function parseMetadata(bytes) {
  const info = { scales: [] };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.length >= 18) {
    const ts = DECODER.decode(bytes.subarray(0, 18));
    if (ts.length === 18 && /^\d{14}$/.test(ts.slice(0, 14))) {
      info.startRecord = `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)} ` +
        `${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}.${ts.slice(15, 18)}`;
    }
  }
  if (bytes.length >= 31) {
    info.intervals = view.getUint32(18);
    info.intervalMs = view.getUint32(22) || 60000;
    info.channels = (bytes[26] << 8) | bytes[27];
  }

  let off = 31;
  while (off + 11 <= bytes.length) {
    info.scales.push({
      value: view.getFloat32(off, false),
      offset: view.getFloat32(off + 4, false),
    });
    off += 11;
  }
  if (bytes.length - off >= 8) { // última entrada, truncada
    info.scales.push({
      value: view.getFloat32(off, false),
      offset: view.getFloat32(off + 4, false),
    });
    off += 8;
  }
  return info;
}

function prepareTable(meta, samples) {
  const scales = meta.scales || [];
  const declared = Number(meta.channels || 0);
  const channelCount = declared || Math.floor(samples.length / CHANNEL_BYTES);
  const channels = [];
  for (let c = 0; c < Math.max(0, channelCount); c += 1) {
    const e = c < scales.length ? scales[c] : {};
    channels.push({
      n: c,
      name: channelName(c),
      value: Number(e.value ?? 1.0),
      offset: Number(e.offset ?? 0.0),
    });
  }
  const recordBytes = Math.max(1, channelCount) * CHANNEL_BYTES;
  const available = Math.floor(samples.length / recordBytes);
  const total = Number(meta.intervals || 0) || available;
  return {
    channels,
    intervals: Math.min(total, available),
    intervalMs: Number(meta.intervalMs || 60000),
    start: meta.startRecord,
    t0: parseRecordDate(meta.startRecord),
  };
}

function* iterateRows(table, samples) {
  const channels = table.channels;
  const recordBytes = channels.length * CHANNEL_BYTES;
  const scale = channels.map((c) => [c.value, c.offset]);
  const view = new DataView(samples.buffer, samples.byteOffset, samples.byteLength);
  let t = table.t0;
  for (let i = 0; i < table.intervals; i += 1) {
    const off = i * recordBytes;
    const values = [];
    for (let c = 0; c < scale.length; c += 1) {
      const base = off + c * CHANNEL_BYTES;
      const min = view.getInt16(base, false);
      const max = view.getInt16(base + 2, false);
      const med = view.getInt16(base + 4, false);
      const [scaleValue, scaleOffset] = scale[c];
      values.push([min * scaleValue + scaleOffset, med * scaleValue + scaleOffset,
        max * scaleValue + scaleOffset]);
    }
    t += table.intervalMs;
    yield { time: t, values };
  }
}

function parseRecordDate(text) {
  if (!text) return Date.UTC(1970, 0, 1);
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{1,6})$/.exec(text);
  if (!m) return Date.UTC(1970, 0, 1);
  const ms = Number((m[7] + "000").slice(0, 3));
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms);
}

function formatDateDMY(ms) {
  const s = new Date(ms).toISOString();
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
}

function formatTimeShort(ms) {
  return new Date(ms).toISOString().slice(11, 19);
}

function formatTimeWithMs(ms) {
  return new Date(ms).toISOString().slice(11, 23);
}

function formatDateTimeWithMs(ms) {
  return `${formatDateDMY(ms)} ${formatTimeWithMs(ms)}`;
}
  Fluke.modules["data/format.js"] = { parseMetadata, prepareTable, iterateRows, formatDateDMY, formatTimeShort, formatTimeWithMs, formatDateTimeWithMs };
})(window);
