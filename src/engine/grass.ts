import * as THREE from "three";
import { parseGrs } from "../formats/grs";
import { getTexture, type Lighting } from "./assets";
import { grassFragment, grassVertex } from "./shaders";
import { gameFile } from "./vfs";

const MAX_DISTANCE = 50; // GRASS_MAX_DIST

/** A location's grass, drawn as one instanced quad per blade from its .grs file. */
export async function loadGrass(path: string, lighting: Lighting, time: { value: number }): Promise<THREE.Mesh | null> {
  const [buffer, texture] = await Promise.all([gameFile(`${path}.grs`), getTexture("Grass/grass.tga")]);
  if (!buffer || !texture) return null;
  const grs = parseGrs(buffer);
  if (!grs.count) return null;

  const blade = new THREE.PlaneGeometry(1, 1);
  blade.translate(0, 0.5, 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = blade.index;
  geometry.setAttribute("position", blade.getAttribute("position"));
  geometry.setAttribute("uv", blade.getAttribute("uv"));
  geometry.setAttribute("bladePos", new THREE.InstancedBufferAttribute(grs.positions, 3));
  geometry.setAttribute("bladeData", new THREE.InstancedBufferAttribute(grs.blades, 4));
  geometry.instanceCount = grs.count;

  const material = new THREE.ShaderMaterial({
    vertexShader: grassVertex,
    fragmentShader: grassFragment,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    uniforms: {
      map: { value: texture },
      time,
      maxDistance: { value: MAX_DISTANCE },
      ambient: { value: lighting.ambient },
      sunColor: { value: lighting.sunColor },
      lightDirection: {
        value: new THREE.Vector2(lighting.sunDirection.x, -lighting.sunDirection.z).normalize(),
      },
      fogColor: { value: lighting.fogColor },
      fogDensity: lighting.fogDensity,
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
