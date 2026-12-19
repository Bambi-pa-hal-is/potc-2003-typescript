import * as THREE from "three";
import { depthCheck } from "./splash";

export interface RainParams {
  drops: number;
  radius: number;
  height: number;
  speed: number;
  length: number;
  color: number;
  windAngle: number;
  windSpeed: number;
  windJitter: number;
  blendTime: number;
  maxBlend: number;
}

/** RAIN::GenerateRain and RAIN::Realize reuse one set of streaks in four falling blocks. */
export class Rain {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly blocks: { lines: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>; age: number; pitch: number }[] = [];
  private readonly windPower: number;
  private readonly windX: number;
  private readonly windZ: number;
  private readonly fall: number;

  constructor(
    private readonly params: RainParams,
    depth?: { sceneDepth: { value: THREE.Texture | null }; viewport: { value: THREE.Vector2 } },
  ) {
    const p = params;
    this.windPower = p.windSpeed / 18;
    this.windX = Math.sin(p.windAngle);
    this.windZ = Math.cos(p.windAngle);
    this.fall = p.speed * (0.2 * 1000 / 60);
    this.group.scale.z = -1;
    const positions = new Float32Array(p.drops * 6);
    const strength = new Float32Array(p.drops * 2);
    for (let i = 0; i < p.drops; i++) {
      const distance = 1.5 + Math.random() * p.radius;
      const angle = Math.random() * 2 * Math.PI;
      const x = distance * Math.cos(angle);
      const y = (1 - 2 * Math.random()) * p.height;
      const z = distance * Math.sin(angle);
      positions.set([x, y, z, x, y + p.length, z], i * 6);
      strength[i * 2] = 1;
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.geometry.setAttribute("strength", new THREE.BufferAttribute(strength, 1));
    for (const height of [0, p.height, p.height / 2, 1.5 * p.height]) {
      const material = new THREE.ShaderMaterial({
        vertexShader: `attribute float strength;
          varying float fade;
          void main() { fade = strength; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `${depth ? depthCheck : ""}
          uniform vec3 color;
          uniform float blend;
          varying float fade;
          void main() { ${depth ? "hideBehindWorld();" : ""} gl_FragColor = vec4(color, blend * fade); }`,
        uniforms: { color: { value: new THREE.Color(p.color) }, blend: { value: p.maxBlend / 255 }, ...depth },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: !depth,
      });
      const lines = new THREE.LineSegments(this.geometry, material);
      lines.frustumCulled = false;
      lines.position.y = height;
      const block = { lines, age: p.blendTime, pitch: this.windPower + (Math.random() - 0.5) * p.windJitter };
      this.reset(block);
      this.blocks.push(block);
      this.group.add(lines);
    }
  }

  private reset(block: (typeof this.blocks)[number]): void {
    const upwind = -6 * 5.4 * this.windPower;
    block.lines.position.x = upwind * this.windX;
    block.lines.position.z = upwind * this.windZ;
    const yaw = Math.random() * 2 * Math.PI;
    const up = new THREE.Vector3(0, 1, 0);
    block.lines.quaternion.setFromAxisAngle(up, Math.PI + this.params.windAngle)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), block.pitch))
      .multiply(new THREE.Quaternion().setFromAxisAngle(up, yaw));
  }

  update(dt: number, eye: THREE.Vector3): void {
    this.group.position.set(eye.x, 0, eye.z);
    const drift = this.fall * this.windPower * dt;
    const p = this.params;
    for (const block of this.blocks) {
      const pos = block.lines.position;
      pos.y -= this.fall * dt;
      pos.x += drift * this.windX;
      pos.z += drift * this.windZ;
      block.age += dt * 1000;
      if (pos.y < eye.y - p.height) {
        const span = 2 * p.height - 1;
        pos.y += span * Math.ceil((eye.y - p.height - pos.y) / span);
        this.reset(block);
        block.age = 0;
      }
      block.lines.material.uniforms.blend.value = Math.min(p.maxBlend / 255, p.blendTime > 0 ? block.age / p.blendTime : 1);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geometry.dispose();
    for (const block of this.blocks) block.lines.material.dispose();
  }
}
