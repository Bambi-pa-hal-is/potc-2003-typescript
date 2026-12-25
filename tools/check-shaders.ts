import { createRequire } from "node:module";
import * as shaders from "../src/engine/shaders";

/**
 * Compiles every shader with glslang, with no browser, window or GPU. Each program is rewritten into
 * the form glslang takes, with the declarations three.js normally adds. This catches
 * syntax, type and missing-symbol errors. It cannot show how anything looks.
 */
const require = createRequire(import.meta.url);
// The module is its own thenable and resolves to itself, so a plain await never finishes.
const glslang = require("@webgpu/glslang")();
await new Promise<void>((resolve) => glslang.then(() => resolve()));

const VERTEX_BUILTINS = [
  "mat4 modelMatrix", "mat4 modelViewMatrix", "mat4 projectionMatrix", "mat4 viewMatrix", "vec3 cameraPosition",
];
const FRAGMENT_BUILTINS = ["vec3 cameraPosition"];
const ATTRIBUTES = ["vec3 position", "vec3 normal", "vec2 uv", "vec3 color"];

function toCheckable(source: string, stage: "vertex" | "fragment", varyings: Map<string, number>): string {
  const uniforms: string[] = [...(stage === "vertex" ? VERTEX_BUILTINS : FRAGMENT_BUILTINS)];
  const samplers: string[] = [];
  let attributes = 0;
  const declared = new Set<string>();

  let body = source
    .replace(/^\s*uniform\s+(sampler2D|samplerCube)\s+(\w+)\s*;/gm, (_m, type, name) => {
      samplers.push(`${type} ${name}`);
      return "";
    })
    .replace(/^\s*uniform\s+bool\s+(\w+)\s*;/gm, (_m, name) => {
      uniforms.push(`int ${name}_flag`);
      return `#define ${name} (${name}_flag != 0)`;
    })
    .replace(/^\s*uniform\s+(\w+)\s+(\w+(?:\[\d+\])?)\s*;.*$/gm, (_m, type, name) => {
      uniforms.push(`${type} ${name}`);
      return "";
    })
    .replace(/^\s*attribute\s+(\w+)\s+(\w+)\s*;/gm, (_m, type, name) => {
      declared.add(name);
      return `layout(location=${attributes++}) in ${type} ${name};`;
    })
    .replace(/^\s*varying\s+(\w+)\s+(\w+)\s*;/gm, (_m, type, name) => {
      if (!varyings.has(name)) varyings.set(name, varyings.size);
      return `layout(location=${varyings.get(name)}) ${stage === "vertex" ? "out" : "in"} ${type} ${name};`;
    })
    .replace(/\btexture(2D|Cube)\b/g, "texture")
    .replace(/\bgl_FragColor\b/g, "fragColor");

  // ES mode applies WebGL's strict typing, such as no implicit int to float.
  const header = ["#version 310 es", "precision highp float;", "precision highp sampler2D;"];
  if (stage === "vertex") {
    for (const a of ATTRIBUTES) {
      const name = a.split(" ")[1];
      if (!declared.has(name)) header.push(`layout(location=${attributes++}) in ${a};`);
    }
  } else {
    header.push("layout(location=0) out vec4 fragColor;");
  }
  header.push(`layout(set=0,binding=0) uniform Block { ${uniforms.map((u) => `${u};`).join(" ")} };`);
  samplers.forEach((s, i) => header.push(`layout(set=0,binding=${i + 1}) uniform ${s};`));
  return `${header.join("\n")}\n${body}`;
}

const programs: [string, string, string][] = [
  ["baked surface", shaders.bakedVertex, shaders.surfaceFragment],
  ["location effects", shaders.locationEffectVertex, shaders.locationEffectFragment],
  ["animated surface", "#define USE_COLOR 1\n" + shaders.litVertex, shaders.surfaceFragment],
  ["lit surface", shaders.litVertex, shaders.surfaceFragment],
  ["sail", shaders.sailVertex, shaders.surfaceFragment],
  ["ammo surface", shaders.litVertex, shaders.ammoFragment],
  ["sky", shaders.skyVertex, shaders.skyFragment],
  ["grass", shaders.grassVertex, shaders.grassFragment],
  ["shadow model", shaders.shadowCasterVertex, shaders.shadowCasterFragment],
  ["shadow smooth", shaders.quadVertex, shaders.shadowBlurFragment],
  ["shadow draw", shaders.shadowReceiverVertex, shaders.shadowReceiverFragment],
  ["composite", shaders.quadVertex, shaders.compositeFragment],
  ["sea", shaders.seaVertex, shaders.seaFragment],
];

let failed = 0;
for (const [name, vertex, fragment] of programs) {
  const varyings = new Map<string, number>();
  for (const [stage, source] of [["vertex", vertex], ["fragment", fragment]] as const) {
    const text = toCheckable(source, stage, varyings);
    try {
      glslang.compileGLSL(text, stage, false);
      console.log(`ok    ${name} ${stage}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name} ${stage}\n${(e as Error).message}`);
    }
  }
}
console.log(failed ? `${failed} failed` : "all shaders compile");
process.exit(failed ? 1 : 0);
