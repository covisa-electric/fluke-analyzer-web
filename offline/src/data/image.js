(function (global) {
  "use strict";
  const Fluke = global.Fluke = global.Fluke || { modules: {} };
const IMAGE_SIGNATURE = new TextEncoder().encode("FBRLE2D");
const imageError = (message) => Object.assign(new Error(message), { name: "InstrumentError" });

async function decodeScreenImage(data) {
  const width = 320, height = 240;
  if (data.length < 207 || !IMAGE_SIGNATURE.every((b, i) => data[i] === b)) {
    throw imageError("Cabecera FBRLE2D incompleta.");
  }
  const palette = data.subarray(15, 15 + 64 * 3);
  const pixels = new Uint8Array(width * height);
  let pos = 207, op = 0;
  for (let y = 0; y < height; y += 1) {
    let x = 0;
    while (x < width) {
      if (pos >= data.length) throw imageError("Datos RLE2D truncados.");
      const b = data[pos];
      if (b & 0x80) {
        if (pos + 1 >= data.length) throw imageError("Comando RLE2D truncado.");
        const code = b & 0x7f, count = data[pos + 1] + 2;
        if (count > width - x) throw imageError("Fila RLE2D excede 320 píxeles.");
        pos += 2;
        if (code < 0x40) {
          pixels.fill(code, op, op + count); op += count; x += count;
        } else {
          let src = op - (0x80 - code) * width;
          for (let i = 0; i < count; i += 1) pixels[op++] = src >= 0 ? pixels[src++] : 0;
          x += count;
        }
      } else {
        if (b >= 64) throw imageError(`Índice de color fuera de rango: ${b}.`);
        pixels[op++] = b; pos += 1; x += 1;
      }
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!context) throw new Error("No se pudo crear el contexto para codificar el PNG.");
  const rgba = context.createImageData(width, height);
  for (let i = 0; i < pixels.length; i += 1) {
    const color = pixels[i], dst = i * 4, src = color * 3;
    // La paleta guarda BGR; se convierte a RGB para PNG.
    const red = palette[src + 2], green = palette[src + 1];
    let blue = palette[src];
    // Los fondos azul claro del LCD llegan como tonos casi neutros verdosos.
    if (green >= 160 && green <= 240 && green - red >= 10 &&
        green - blue >= 10 && Math.abs(red - blue) <= 8) {
      blue = Math.min(255, green + 8);
    }
    rgba.data[dst] = red;
    rgba.data[dst + 1] = green;
    rgba.data[dst + 2] = blue;
    rgba.data[dst + 3] = 255;
  }
  context.putImageData(rgba, 0, 0);
  const png = await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("No se pudo codificar la imagen PNG.")), "image/png");
  });
  return new Uint8Array(await png.arrayBuffer());
}
  Fluke.modules["data/image.js"] = { decodeScreenImage };
})(window);
