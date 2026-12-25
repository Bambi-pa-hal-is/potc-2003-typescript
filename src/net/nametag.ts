import * as THREE from "three";

/** A player's name over their head, in their colour. */
export function nameTag(name: string, colour: readonly [number, number, number]): THREE.Sprite {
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
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas), depthWrite: false, fog: false }));
  sprite.scale.set(1.6, 0.3, 1);
  return sprite;
}
