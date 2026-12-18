// Genera offline/ a partir de index.html y src/ para que la app se pueda
// abrir con doble clic (file://) sin módulos ES ni servidor local.
import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "src");
const outDir = join(root, "offline");

function listJsFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listJsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(full);
  }
  return files;
}

function moduleId(file) {
  return relative(srcDir, file).split(sep).join("/");
}

function resolveImport(fromId, spec) {
  if (!spec.startsWith(".")) {
    throw new Error(`Import no relativo no soportado en ${fromId}: ${spec}`);
  }
  const target = resolve(dirname(join(srcDir, fromId)), spec);
  return relative(srcDir, target).split(sep).join("/");
}

function parseSpecifiers(list, file) {
  return list.split(",").map((item) => item.trim()).filter(Boolean).map((item) => {
    const match = item.match(/^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/);
    if (!match) throw new Error(`Especificador no soportado en ${file}: ${item}`);
    return { name: match[1], alias: match[2] || match[1] };
  });
}

function transformModule(id, source) {
  const imports = [];
  const exports = [];
  let code = source;

  code = code.replace(
    /^[ \t]*import\s+\{([\s\S]*?)\}\s+from\s+["']([^"']+)["'];?[ \t]*$/gm,
    (match, names, spec) => {
      const target = resolveImport(id, spec);
      imports.push(target);
      const bindings = parseSpecifiers(names, id).map(({ name, alias }) =>
        name === alias ? name : `${name}: ${alias}`).join(", ");
      return `const { ${bindings} } = Fluke.modules[${JSON.stringify(target)}];`;
    },
  );

  code = code.replace(
    /^[ \t]*export\s+\{([\s\S]*?)\};?[ \t]*$/gm,
    (match, names) => {
      for (const { name, alias } of parseSpecifiers(names, id)) {
        exports.push({ local: name, exported: alias });
      }
      return "";
    },
  );

  code = code.replace(
    /^[ \t]*export\s+((?:async\s+)?function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (match, kind, name) => {
      exports.push({ local: name, exported: name });
      return `${kind} ${name}`;
    },
  );

  if (/^[ \t]*(?:import|export)\b/m.test(code)) {
    throw new Error(`Quedaron imports/exports sin transformar en ${id}`);
  }

  const exported = exports.map(({ local, exported }) =>
    local === exported ? local : `${JSON.stringify(exported)}: ${local}`).join(", ");

  return {
    id,
    imports,
    code: [
      "(function (global) {",
      '  "use strict";',
      "  const Fluke = global.Fluke = global.Fluke || { modules: {} };",
      code.trimEnd(),
      `  Fluke.modules[${JSON.stringify(id)}] = { ${exported} };`,
      "})(window);",
      "",
    ].join("\n"),
  };
}

const modules = new Map();
for (const file of listJsFiles(srcDir)) {
  const id = moduleId(file);
  modules.set(id, transformModule(id, readFileSync(file, "utf8")));
}

const state = new Map();
const order = [];
function visit(id) {
  const current = state.get(id);
  if (current === 2) return;
  if (current === 1) throw new Error(`Dependencia circular detectada en ${id}`);
  state.set(id, 1);
  const mod = modules.get(id);
  if (!mod) throw new Error(`Módulo importado no encontrado: ${id}`);
  for (const dep of mod.imports) visit(dep);
  state.set(id, 2);
  order.push(id);
}
for (const id of [...modules.keys()].sort()) visit(id);

let html = readFileSync(join(root, "index.html"), "utf8");
const moduleScript = /^[ \t]*<script\s+type="module"\s+src="src\/app\.js"\s*><\/script>[ \t]*$/m;
if (!moduleScript.test(html)) {
  throw new Error("No se encontró el script de módulo src/app.js en index.html");
}
const scripts = order.map((id) => `  <script defer src="src/${id}"></script>`).join("\n");
html = html.replace(moduleScript, scripts);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
cpSync(srcDir, join(outDir, "src"), { recursive: true });
for (const [id, mod] of modules) {
  writeFileSync(join(outDir, "src", ...id.split("/")), mod.code, "utf8");
}
writeFileSync(join(outDir, "index.html"), html, "utf8");

console.log(`Generado offline/ con ${modules.size} módulos en scripts clásicos.`);
