import * as THREE from "three";
import type { Lighting } from "./assets";
import { Character } from "./character";

/**
 * The talking head of LegacyDialog: Heads/h_<model>.gm, animated by Heads/h_<model>.ani, in a window of
 * the dialog frame. The engine clears only depth there, so the frame's own art shows behind the head.
 * Its texture is the character's own: DIALOG.dll sets the texture path "characters\\" for it.
 * It has a canvas of its own, over the interface canvas, so the frame cannot cover it.
 */

const LEFT = 31; // headViewport, in the dialog's 640x480 space
const TOP = 28;
const WIDTH = 115;
const HEIGHT = 157;
const FOV_X = Math.PI / 2 - 1.49; // BuildProjectionMatrix(PId2 - 1.49f, 116, 158, 1, 10)
const ASPECT = 116 / 158;
const IDLE = "dialog_idle";
const TALK = "dialog_all";
const FALLBACK = "h_capitan"; // ch.headModel's default in characters_init.c

export class DialogHead {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** The game is left-handed: mirroring z here lets the camera look along the game's +z. */
  private readonly root = new THREE.Group();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly lighting: Lighting;
  private head: Character | null = null;
  private name = "";

  constructor(
    private readonly canvas: HTMLCanvasElement,
    shared: Lighting,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    const fovY = 2 * Math.atan(Math.tan(FOV_X / 2) / ASPECT);
    this.camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(fovY), WIDTH / HEIGHT, 1, 10);
    this.root.scale.z = -1;
    this.scene.add(this.root);
    // headLight, white, from Direction (-1, -1, 2). The ambient stays the scene's, as the engine leaves it.
    const toLight = new THREE.Vector3(1, 1, 2).normalize();
    this.lighting = { ...shared, sunColor: new THREE.Color(1, 1, 1), sunDirection: toLight };
  }

  /** Shows a head, or none for an empty name. */
  async show(name: string): Promise<void> {
    if (name === this.name) return;
    this.name = name;
    if (this.head) {
      this.root.remove(this.head.group);
      this.head.dispose();
      this.head = null;
    }
    this.canvas.hidden = !name;
    if (!name) return;
    const head =
      (await Character.load(name, `Heads/${name}`, this.lighting, "Heads", "Characters")) ??
      (await Character.load(FALLBACK, `Heads/${FALLBACK}`, this.lighting, "Heads", "Characters"));
    if (!head || name !== this.name) {
      head?.dispose();
      return;
    }
    const g = head.group;
    // model->mtx = translate(0, 0.025, 0) * rotate(0.1, PI - 0.1, 0) * translate(0, 0, 4), in D3D's order.
    g.position.set(0, 0.025, 0).applyEuler(new THREE.Euler(0.1, Math.PI - 0.1, 0, "YXZ"));
    g.position.z += 4;
    g.rotation.set(0.1, Math.PI - 0.1, 0, "YXZ");
    this.root.add(g);
    this.head = head;
    this.act(false);
  }

  /** dialog_all while a voice plays, dialog_idle otherwise. */
  act(talking: boolean): void {
    this.head?.animator.play(talking ? TALK : IDLE);
  }

  update(dt: number, screenWidth: number, screenHeight: number): void {
    const { head, canvas, renderer, scene, camera } = this;
    if (!head) return;
    const sx = screenWidth / 640;
    const sy = screenHeight / 480;
    const width = Math.round(WIDTH * sx);
    const height = Math.round(HEIGHT * sy);
    canvas.style.left = `${Math.round(LEFT * sx)}px`;
    canvas.style.top = `${Math.round(TOP * sy)}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);
    head.update(dt);
    renderer.render(scene, camera);
  }
}
