import * as THREE from "three";
import { overSea, type WorldDepth } from "../engine/oversea";

/** A player's name over their head, in their colour. Walls hide it, by the depth of the world as drawn before the sea. */
export function nameTag(name: string, colour: readonly [number, number, number], depth: WorldDepth): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const context = canvas.getContext("2d")!;
  context.font = "bold 52px Georgia, serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.lineWidth = 12;
  context.strokeStyle = "rgba(0, 0, 0, 0.85)";
  context.strokeText(name, 256, 48, 500);
  context.fillStyle = `rgb(${colour.map((c) => Math.round(c + (255 - c) * 0.45)).join(",")})`;
  context.fillText(name, 256, 48, 500);
  const material = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), fog: false });
  const sprite = new THREE.Sprite(material);
  overSea(sprite, material, depth);
  sprite.scale.set(1.6, 0.3, 1);
  return sprite;
}
