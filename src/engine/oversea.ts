import * as THREE from "three";

/**
 * The sea is laid over the finished world, by the world's depth. What is see-through leaves no depth, so the sea would
 * cover it even where it is in front. Such things are on a layer of their own, drawn once more after the sea, and tested
 * here against the depth of the world.
 */
export const OVER_SEA_LAYER = 4;

export interface WorldDepth {
  sceneDepth: { value: THREE.Texture | null };
  viewport: { value: THREE.Vector2 };
}

export function overSea(object: THREE.Object3D, material: THREE.Material, depth: WorldDepth): void {
  material.depthTest = false;
  material.depthWrite = false;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, depth);
    shader.fragmentShader = shader.fragmentShader.replace(
      "void main() {",
      "uniform sampler2D sceneDepth;\nuniform vec2 viewport;\nvoid main() {\n  if (gl_FragCoord.z > texture2D(sceneDepth, gl_FragCoord.xy / viewport).r) discard;\n",
    );
  };
  object.layers.set(OVER_SEA_LAYER);
}
