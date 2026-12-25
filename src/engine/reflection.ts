/**
 * SEA::Realize's cube map: what the sea mirrors, drawn every frame from as far below the water as the eye is above
 * it. Only the "sea_reflection" layer is in it: the sky, the sun's glow, lightning, sails, flags and an island's own
 * simple _refl model. Straight down is never drawn, as in the original.
 */
import * as THREE from "three";
import { REFLECTED_LAYER } from "./sky";

/** Sea.CubeMap.Size on the PC, in WhrSea.c. */
const SIZE = 256;
const NEAR = 1;
const FAR = 9000;
const DOWN = 3; // the cube's -Y face

export class SeaMirror {
  private readonly target = new THREE.WebGLCubeRenderTarget(SIZE);
  private readonly cube = new THREE.CubeCamera(NEAR, FAR, this.target);

  constructor() {
    this.cube.layers.set(REFLECTED_LAYER);
    for (const c of this.cube.children) (c as THREE.PerspectiveCamera).layers.set(REFLECTED_LAYER);
  }

  get texture(): THREE.CubeTexture {
    return this.target.texture;
  }

  /** eye is in the scene's own coordinates, whose matrices must be up to date. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Vector3): void {
    const { cube, target } = this;
    if (cube.coordinateSystem !== renderer.coordinateSystem) {
      cube.coordinateSystem = renderer.coordinateSystem;
      cube.updateCoordinateSystem();
    }
    cube.position.set(eye.x, -eye.y, eye.z);
    cube.updateMatrixWorld(true);
    const auto = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    try {
      cube.children.forEach((camera, face) => {
        if (face === DOWN) return;
        renderer.setRenderTarget(target, face);
        renderer.render(scene, camera as THREE.PerspectiveCamera);
      });
    } finally {
      scene.matrixWorldAutoUpdate = auto;
      renderer.setRenderTarget(null);
    }
  }
}
