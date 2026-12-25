/**
 * Every GLSL program in the game, each following the original's technique files in
 * MODULES/Techniques. They are plain strings with no three.js imports, so tools/check-shaders.ts can
 * compile them without a browser.
 */

const sharedVaryings = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vUv1;
  varying vec3 vLight;
  varying float vDepth;
`;

/** Location geometry: lighting is baked into vertex colours. */
export const bakedVertex = /* glsl */ `
  attribute vec2 uv1;
  ${sharedVaryings}
  void main() {
    vUv = uv;
    vUv1 = uv1;
    vLight = color.rgb;
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

/** D3D lighting with one directional sun, as Lighting = true gives the Animation technique. */
export const litVertex = /* glsl */ `
  uniform vec3 ambient;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  uniform float materialDiffuse;
  uniform vec3 lightPosition[8];
  uniform vec3 lightColor[8];
  uniform vec4 lightFalloff[8]; // att0, att1, att2, range; range 0 leaves the slot off
  ${sharedVaryings}
  varying vec3 vReflect;
  void main() {
    vUv = uv;
    vUv1 = uv;
    vec3 n = normalize(mat3(modelMatrix) * normal);
    vec4 world = modelMatrix * vec4(position, 1.0);
    // Animation uses the mesh colour before the texture stage doubles the result.
    #ifdef USE_COLOR
      vec3 diffuse = color.rgb;
      vec3 light = ambient * diffuse;
    #else
      vec3 diffuse = vec3(materialDiffuse);
      vec3 light = ambient;
    #endif
    light += sunColor * diffuse * max(dot(n, sunDirection), 0.0);
    for (int i = 0; i < 8; i++) {
      vec3 toLight = lightPosition[i] - world.xyz;
      float d = length(toLight);
      if (d >= lightFalloff[i].w) continue;
      float falloff = 1.0 / (lightFalloff[i].x + lightFalloff[i].y * d + lightFalloff[i].z * d * d);
      light += lightColor[i] * diffuse * falloff * max(dot(n, toLight / max(d, 0.0001)), 0.0);
    }
    vLight = min(light, vec3(1.0)); // the fixed function pipeline clamps vertex colour
    vReflect = reflect(normalize(world.xyz - cameraPosition), n);
    vec4 view = viewMatrix * world;
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

/** WdmModelDrawStd and WdmModelDrawStdA: the texture and nothing else, with the ship's fade as alpha. */
export const mapModelVertex = /* glsl */ `
  varying vec2 vUv;
  varying float vHeight;
  void main() {
    vUv = uv;
    vHeight = position.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const mapModelFragment = /* glsl */ `
  uniform sampler2D base;
  uniform float alpha;
  uniform vec4 sails; // a player's colour, and whether there is one: not in the original
  varying vec2 vUv;
  varying float vHeight;
  void main() {
    vec3 c = texture2D(base, vUv).rgb;
    if (sails.a > 0.0 && vHeight > 2.3) {
      // Canvas is the light part of the one texture that hull and sails share.
      float light = max(c.r, max(c.g, c.b));
      c = mix(c, sails.rgb * light * 1.25, smoothstep(0.35, 0.55, light));
    }
    gl_FragColor = vec4(c, alpha);
  }
`;

/** WdmSea's grid: 0 to 1 across its 6000 metres, with v running against z. */
export const mapSeaVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = vec2(position.x / 6000.0 + 0.5, 0.5 - position.z / 6000.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** WdmSeaDraw1 and 2: the matrix scales by 3 and shifts by -1, so the chart fills the middle third and clamps. */
export const mapSeaFragment = /* glsl */ `
  uniform sampler2D base;
  uniform float alpha;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(base, clamp(vUv * 3.0 - 1.0, 0.0, 1.0)).rgb, alpha);
  }
`;

/** WdmSeaDraw3: the matrix repeats the waves 60 times, and tfactor's colour lerps one frame to the next. */
export const mapWaveFragment = /* glsl */ `
  uniform sampler2D frameA;
  uniform sampler2D frameB;
  uniform float mixAmount;
  uniform float alpha;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv * 60.0;
    gl_FragColor = vec4(mix(texture2D(frameA, uv).rgb, texture2D(frameB, uv).rgb, mixAmount), alpha);
  }
`;

/** shadow_model: the body in one flat colour, as the light sees it. */
export const shadowCasterVertex = /* glsl */ `
  void main() {
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  }
`;

export const shadowCasterFragment = /* glsl */ `
  uniform vec3 density;
  void main() {
    gl_FragColor = vec4(density, 1.0);
  }
`;

/**
 * Shadow::Smooth: nine bilinear samples 1.5 texels apart, each at 28/255 as the original's integer
 * maths gives, with the density falling off from the feet to the head.
 */
export const shadowBlurFragment = /* glsl */ `
  uniform sampler2D map;
  uniform float spacing;
  uniform vec3 headDensity;
  varying vec2 vUv;
  void main() {
    vec3 sum = vec3(0.0);
    for (int x = -1; x <= 1; x++) {
      for (int y = -1; y <= 1; y++) {
        sum += texture2D(map, vUv + vec2(float(x), float(y)) * spacing).rgb;
      }
    }
    gl_FragColor = vec4(sum * (28.0 / 255.0) * mix(vec3(1.0), headDensity, vUv.y), 1.0);
  }
`;

/** shadow_draw, on polygons already in display space. */
export const shadowReceiverVertex = /* glsl */ `
  uniform mat4 lightMatrix;
  varying vec4 vProjected;
  varying vec3 vPlace;
  void main() {
    vPlace = position;
    vProjected = lightMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

export const shadowReceiverFragment = /* glsl */ `
  uniform sampler2D map;
  uniform float shade;
  uniform vec4 cutPlane;
  varying vec4 vProjected;
  varying vec3 vPlace;
  void main() {
    if (dot(cutPlane.xyz, vPlace) > cutPlane.w) discard;
    vec2 uv = vProjected.xy / vProjected.w * 0.5 + 0.5;
    if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) discard;
    gl_FragColor = vec4(texture2D(map, uv).rgb * 2.0 * shade, 1.0); // modulate2x
  }
`;

/** ShipSail: canvas lets light through, so either face takes the sun. */
export const sailVertex = /* glsl */ `
  uniform vec3 ambient;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  attribute float holes;
  attribute vec2 damageUv;
  attribute float triangular;
  varying float vHoles;
  varying vec2 vDamageUv;
  varying float vTriangular;
  ${sharedVaryings}
  void main() {
    vHoles = holes;
    vDamageUv = damageUv;
    vTriangular = triangular;
    vUv = uv;
    vUv1 = uv;
    vec3 n = normalize(mat3(modelMatrix) * normal);
    vLight = min(ambient + sunColor * (0.35 + 0.65 * abs(dot(n, sunDirection))), vec3(1.0));
    vec4 view = viewMatrix * modelMatrix * vec4(position, 1.0);
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

/** GEOM_SERVICE::SetMaterial: base x vertex x 2, or base x detail x 2 x vertex x 2. */
export const surfaceFragment = /* glsl */ `
  uniform sampler2D base;
  uniform sampler2D detail;
  uniform bool hasDetail;
  uniform float alphaCut;
  uniform float blend;
  uniform float groundDetail;
  uniform vec3 fogColor;
  uniform float fogDensity;
  ${sharedVaryings}
  void main() {
    vec4 t = texture2D(base, vUv);
    if (t.a < alphaCut) discard;
    vec3 c = t.rgb;
    if (hasDetail) {
      vec3 grain = texture2D(detail, vUv1).rgb;
      // The ground already contains baked shadows. Add signed grain at the
      // material's diffuse strength so it remains visible under the trees.
      c = groundDetail >= 0.0 ? c + (grain - 0.5) * groundDetail : c * grain * 2.0;
      c = clamp(c, 0.0, 1.0);
    }
    c = clamp(c * vLight * 2.0, 0.0, 1.0);
    float fog = exp(-fogDensity * vDepth);
    gl_FragColor = vec4(mix(fogColor, c, fog), blend);
  }
`;

/** ShipSail multiplies canvas alpha by the tear atlas on damaged regions. */
export const sailFragment = /* glsl */ `
  uniform sampler2D base;
  uniform sampler2D holeMap;
  uniform bool hasHoleMap;
  uniform float alphaCut;
  uniform vec3 dye; // a player's colour, not in the original: white leaves the canvas as it is
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying float vHoles;
  varying vec2 vDamageUv;
  varying float vTriangular;
  ${sharedVaryings}
  void main() {
    int mask = int(vHoles + 0.5);
    vec4 t = texture2D(base, vUv);
    if (mask != 0 && hasHoleMap) {
      bool triangle = vTriangular > 0.5;
      int columns = triangle ? 4 : 3;
      int x = min(int(vDamageUv.x * float(columns)), columns - 1);
      int y = min(int(vDamageUv.y * 4.0), 3);
      int bit = triangle ? x * (x + 1) / 2 + max(0, y - (3 - x)) : x * 4 + y;
      if (((mask >> bit) & 1) == 1) {
        // SAILONE::SetTextureCoordinate uses U = 1 + 0.5u with mirrored addressing.
        vec2 atlas = vec2(1.0 - 0.5 * vDamageUv.x, 0.5 * vDamageUv.y + (triangle ? 0.5 : 0.0));
        t.a *= texture2D(holeMap, atlas).a;
      }
    }
    if (t.a < alphaCut) discard;
    vec3 c = clamp(t.rgb * dye * vLight * 2.0, 0.0, 1.0);
    float fog = exp(-fogDensity * vDepth);
    gl_FragColor = vec4(mix(fogColor, c, fog), 1.0);
  }
`;

/** The location techniques that move their textures or use their alpha. Also passes the reflection on. */
export const locationEffectVertex = /* glsl */ `
  attribute vec2 uv1;
  uniform vec4 slide;
  uniform float time;
  ${sharedVaryings}
  varying vec3 vReflect;
  void main() {
    vUv = uv + slide.xy * time;
    vUv1 = uv1 + slide.zw * time;
    vLight = color.rgb;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vReflect = reflect(normalize(world.xyz - cameraPosition), normalize(mat3(modelMatrix) * normal));
    vec4 view = viewMatrix * world;
    vDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

/**
 * maineffects.sha, by mode. 0: blended models, windows and river beds. 1: LocationRiver and its floor blend, the two
 * layers added signed. 2: LocationWaterFall, each layer's alpha multiplied. 3: LocVisRays, lit by nothing.
 * 4: EnvironmentShader, the reflection laid over by the texture's alpha and the script's reflection.
 */
export const locationEffectFragment = /* glsl */ `
  uniform sampler2D base;
  uniform sampler2D detail;
  uniform bool hasDetail;
  uniform int mode;
  uniform float fixedAlpha;
  uniform float reflection;
  uniform vec3 fogColor;
  uniform float fogDensity;
  ${sharedVaryings}
  varying vec3 vReflect;
  void main() {
    vec4 t = texture2D(base, vUv);
    vec4 second = texture2D(detail, vUv1);
    vec3 c = t.rgb;
    float alpha = t.a;
    if (mode == 0 && hasDetail) c = clamp(c * second.rgb * 2.0, 0.0, 1.0);
    if (mode == 1 && hasDetail) c = clamp(c + second.rgb - 0.5, 0.0, 1.0);
    if (mode == 2) alpha *= second.a;
    if (mode == 3) c *= second.rgb;
    if (mode != 3) c = clamp(c * vLight * 2.0, 0.0, 1.0);
    if (mode == 4) {
      c = mix(c, texture2D(detail, vReflect.xy * 0.5 + 0.5).rgb, t.a * reflection);
      alpha = 1.0;
    }
    if (fixedAlpha >= 0.0) alpha = fixedAlpha;
    float fog = exp(-fogDensity * vDepth);
    gl_FragColor = vec4(mode == 3 ? c * fog : mix(fogColor, c, fog), alpha);
  }
`;



/** EnvAmmoShader: lit texture, blended to the environment map by the texture's own alpha. */
export const ammoFragment = /* glsl */ `
  uniform sampler2D base;
  uniform sampler2D environment;
  uniform vec3 fogColor;
  uniform float fogDensity;
  ${sharedVaryings}
  varying vec3 vReflect;
  void main() {
    vec4 t = texture2D(base, vUv);
    vec3 c = clamp(t.rgb * vLight * 2.0, 0.0, 1.0);
    c = mix(c, texture2D(environment, vReflect.xy).rgb, t.a);
    float fog = exp(-fogDensity * vDepth);
    gl_FragColor = vec4(mix(fogColor, c, fog), 1.0);
  }
`;

/** The sky box in game coordinates, from SKY: four walls stacked in sky_side and a lid in sky_up. */
const skyBox = /* glsl */ `
  uniform sampler2D skySide;
  uniform sampler2D skyUp;
  vec3 skyBox(vec3 d) {
    float ax = abs(d.x);
    float az = abs(d.z);
    float side = max(max(ax, az), 0.0001);
    float y = d.y / side;
    if (y >= 1.0) {
      vec2 lid = d.xz / d.y;
      return texture2D(skyUp, vec2((1.0 - lid.x) * 0.5, (lid.y + 1.0) * 0.5)).rgb;
    }
    float wall;
    float u;
    if (az >= ax) {
      wall = d.z < 0.0 ? 0.0 : 2.0;
      u = d.z < 0.0 ? (1.0 + d.x / az) * 0.5 : (1.0 - d.x / az) * 0.5;
    } else {
      wall = d.x > 0.0 ? 1.0 : 3.0;
      u = d.x > 0.0 ? (1.0 + d.z / ax) * 0.5 : (1.0 - d.z / ax) * 0.5;
    }
    float v = (wall + 1.0 - clamp(y, 0.002, 0.998)) / 4.0;
    return texture2D(skySide, vec2(clamp(u, 0.002, 0.998), v)).rgb;
  }
`;

const SKY_FOG_RADIUS = "2000.0";

/**
 * Sky technique, turned by Sky.Angle, plus SkyFog, whose alpha falls off over Fog.Height (WhrCalcFogColor) and whose
 * dome neither turns nor hangs as low as the box. In the sea's reflection the box is also drawn upside down below,
 * where the dome has nothing.
 */
export const skyVertex = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const skyFragment = /* glsl */ `
  uniform vec3 fogColor;
  uniform float fogHeight;
  uniform float skyAngle;
  uniform float fogDrop;
  uniform bool mirrored;
  varying vec3 vDirection;
  ${skyBox}
  void main() {
    vec3 d = normalize(vDirection);
    float up = normalize(vDirection - vec3(0.0, fogDrop, 0.0)).y;
    float fog = 1.0 - clamp(max(up, 0.0) * ${SKY_FOG_RADIUS} / fogHeight, 0.0, 1.0);
    if (mirrored) {
      if (up < 0.0) fog = 0.0;
      d.y = abs(d.y);
    }
    float s = sin(skyAngle);
    float c = cos(skyAngle);
    d = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
    gl_FragColor = vec4(mix(skyBox(d), fogColor, fog), 1.0);
  }
`;

/**
 * The Grass vertex shader. The engine packs a blade as frame, height, width, angle, which reach the
 * shader as z, y, x, w: so the field named frame picks the rotation and the one named angle the
 * atlas cell. The height is a square root, which is what makes a blade stand about 0.4 m tall.
 */
export const grassVertex = /* glsl */ `
  attribute vec3 bladePos;
  attribute vec4 bladeData;
  uniform float time;
  uniform float maxDistance;
  uniform vec3 ambient;
  uniform vec3 sunColor;
  uniform vec2 lightDirection;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vDepth;

  const float TWO_PI = 6.2831853;
  const float MAX_WIDTH = 1.0;
  const float MAX_HEIGHT = 0.2;
  const float LIT_WIND_FACTOR = 0.7;

  void main() {
    float angle = bladeData.z * TWO_PI / 16.0;
    vec2 facing = vec2(sin(angle), cos(angle));
    float cell = bladeData.w;
    vec2 atlas = vec2(mod(cell, 4.0), floor(cell / 4.0)) / 4.0;

    vec2 offset = vec2(position.x + 0.5, position.y);
    vec2 size = bladeData.xy * vec2(0.3 * MAX_WIDTH, 0.4 * MAX_HEIGHT) + vec2(0.7 * MAX_WIDTH, 0.6 * MAX_HEIGHT);

    float gust = sin(time * 1.7 + bladePos.x * 0.8 + bladePos.z * 0.6) + 0.5 * sin(time * 3.1 + bladePos.z * 1.3);
    vec2 wind = vec2(0.09, 0.05) * gust;

    vec3 p = bladePos;
    p.xz += wind * offset.y - facing * size.x * (offset.x - 0.5);
    p.y += sqrt(max(size.y - dot(wind, wind), 0.0)) * offset.y;

    float k = clamp(dot(wind, lightDirection), -0.5, 1.0) * 0.9 * LIT_WIND_FACTOR * offset.y;
    float luma = dot(ambient, vec3(0.299, 0.587, 0.114));
    vec3 base = (vec3(luma) * 0.7 + ambient * 0.3) * 0.8;
    vec3 light = pow(clamp(sunColor, 0.0, 1.0), vec3(0.2));

    vec4 view = modelViewMatrix * vec4(p, 1.0);
    vDepth = -view.z;
    vColor = vec4(base + light * k, 1.0 - smoothstep(maxDistance * 0.8, maxDistance, vDepth));
    vUv = atlas + offset * vec2(0.245, -0.245);
    gl_Position = projectionMatrix * view;
  }
`;

/** The Grass technique: colour modulate2x, alpha modulate, tested at 80, then normal blending. */
export const grassFragment = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec2 vUv;
  varying vec4 vColor;
  varying float vDepth;
  void main() {
    vec4 t = texture2D(map, vUv);
    float alpha = t.a * vColor.a;
    if (alpha <= 80.0 / 255.0) discard;
    vec3 c = clamp(t.rgb * vColor.rgb * 2.0, 0.0, 1.0);
    float fog = exp(-fogDensity * vDepth);
    gl_FragColor = vec4(mix(fogColor, c, fog), alpha);
  }
`;


export const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Puts the world on screen unchanged. The original has no colour grading. */
export const compositeFragment = /* glsl */ `
  uniform sampler2D scene;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(scene, vUv).rgb, 1.0);
  }
`;

/**
 * The per-vertex half of the sea. sea.dll fills these colours on the CPU at 0x10005d70, and the wave
 * sum is SEA::WaveXZ. Everything below works in game coordinates, where z is display z mirrored.
 */
export const seaVertex = /* glsl */ `
  uniform vec4 waves[10]; // x and z cycle units per metre, amplitude, phase in cycle units
  uniform int waveCount;
  uniform float waveScale;
  uniform float seaOffset;
  uniform float maxWaveDistance;
  uniform float frenelCoefficient;
  uniform float attenuation;
  uniform float reflectivity;
  uniform float transparency;
  uniform vec3 seaSkyColor;
  uniform vec3 waterColor;
  uniform float bumpTile;
  uniform vec2 bumpOffset;
  uniform vec2 windDirection;
  varying vec3 vPosition;
  varying vec3 vNormal;
  varying vec4 vDiffuse;
  varying vec3 vSpecular;
  varying vec2 vBumpUv;
  varying float vFoam;
  varying float vViewDepth;

  const float CYCLE_TO_RADIANS = 0.0030679617;

  float fresnelTable(float cosine) {
    float index = clamp(floor(cosine * 255.0 + 256.5), 0.0, 511.0);
    float x = (index - 256.0) / 256.0;
    float n = frenelCoefficient;
    float g = sqrt(n * n * (x * x - 1.0) + 1.0);
    float a = (x - g * n) / (g * n + x);
    float b = (n * x - g) / (n * x + g);
    return clamp((a * a + b * b) * 0.5, 0.0, 0.9);
  }

  float attenuationTable(float steepness) {
    float index = floor(abs(steepness) * 511.0 + 0.5);
    return index < 0.5 ? 0.0 : exp(-attenuation / (index / 512.0));
  }

  void main() {
    vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
    vec3 eye = vec3(cameraPosition.x, cameraPosition.y, -cameraPosition.z);
    vec3 g = vec3(world.x, 0.0, -world.z);

    float dist = length(g.xz - eye.xz);
    float k = max(1.0 - dist / maxWaveDistance, 0.0) * waveScale;
    float height = 0.0;
    vec2 slope = vec2(0.0);
    for (int i = 0; i < waveCount; i++) {
      vec4 w = waves[i];
      float a = (dot(g.xz, w.xy) + w.w) * CYCLE_TO_RADIANS;
      height += w.z * cos(a);
      slope -= w.xy * w.z * sin(a) * CYCLE_TO_RADIANS;
    }
    g.y = height * k + seaOffset;
    vec3 n = normalize(vec3(-slope.x * k, 1.0, -slope.y * k));

    vec3 V = normalize(g - eye);
    float fresnel = fresnelTable(-dot(V, n));
    float attenuated = attenuationTable(V.y);
    vDiffuse = vec4(fresnel * reflectivity * seaSkyColor, (1.0 - fresnel) * attenuated * transparency);
    vSpecular = (1.0 - attenuated) * (1.0 - fresnel) * waterColor;

    vBumpUv = g.xz * bumpTile + bumpOffset;
    vFoam = clamp(-(windDirection.y * n.z + windDirection.x * n.x), 0.0, 1.0);
    vPosition = g;
    vNormal = n;

    vec4 view = viewMatrix * vec4(g.x, g.y, -g.z, 1.0);
    vViewDepth = -view.z;
    gl_Position = projectionMatrix * view;
  }
`;

/**
 * The per-pixel half: SeaPS_GF3Reflect (reflection x diffuse + specular, blended One, SrcAlpha), then
 * SeaPS_GF3ReflectSunRoad added on top, then SeaPS_Foam. The world is already in sceneColor, as the
 * Sea sits after location models in the realize layer.
 */
export const seaFragment = /* glsl */ `
  uniform sampler2D sceneColor;
  uniform sampler2D sceneDepth;
  uniform sampler2D terrainDepth;
  uniform sampler2D shoreMap;
  uniform vec4 shoreBounds;
  uniform bool hasShoreMap;
  uniform bool hasTerrainDepth;
  uniform vec2 terrainCenter;
  uniform sampler2D bumpA;
  uniform sampler2D bumpB;
  uniform sampler2D foamA;
  uniform sampler2D foamB;
  uniform sampler2D wakeMap;
  uniform vec3 wakeBounds;
  uniform samplerCube reflection;
  uniform float bumpBlend;
  uniform vec2 resolution;
  uniform vec3 sunDirection;
  uniform vec3 foamColor;
  uniform vec3 fogColor;
  uniform float fogDensity;
  uniform float roadStart;
  uniform float roadPower;
  uniform vec3 roadColor1;
  uniform vec3 roadColor2;
  uniform float shoreDepth;
  uniform float bigFoam;
  uniform float seaTime;
  varying vec3 vPosition;
  varying vec3 vNormal;
  varying vec4 vDiffuse;
  varying vec3 vSpecular;
  varying vec2 vBumpUv;
  varying float vFoam;
  varying float vViewDepth;

  // The sun road cubemap sea.dll builds at 0x10002690.
  vec3 road(vec3 d) {
    float k = dot(d, sunDirection);
    k = k >= roadStart ? (k - roadStart) / (1.0 - roadStart) : 0.0;
    float p = clamp(pow(k, roadPower), 0.0, 1.0);
    return mix(roadColor1, roadColor2, p) * k;
  }

  void main() {
    vec2 screen = gl_FragCoord.xy / resolution;
    float behind = texture2D(sceneDepth, screen).r;
    if (gl_FragCoord.z > behind) discard;

    // texm3x3vspec: the bump normal through the vertex basis, then reflect the eye through it.
    vec3 bump = mix(texture2D(bumpA, vBumpUv).rgb, texture2D(bumpB, vBumpUv).rgb, bumpBlend) * 2.0 - 1.0;
    vec3 n = normalize(vNormal);
    vec3 S = normalize(vec3(0.0, n.z, -n.y));
    vec3 T = normalize(cross(n, S));
    vec3 U = normalize(cross(S, T));
    vec3 t = bump.r * S + bump.g * T + bump.b * U;
    vec3 N = vec3(-t.y, t.x, t.z);

    vec3 eye = vec3(cameraPosition.x, cameraPosition.y, -cameraPosition.z);
    vec3 E = normalize(eye - vPosition);
    vec3 R = normalize(2.0 * dot(N, E) / dot(N, N) * N - E);

    // The cube map of the "sea_reflection" layer, drawn in the mirrored world's own frame.
    vec3 src = textureCube(reflection, vec3(R.x, R.y, -R.z)).rgb * vDiffuse.rgb + vSpecular;
    float fog = exp(-fogDensity * vViewDepth);
    src = mix(fogColor, src, fog);
    vec3 c = src + texture2D(sceneColor, screen).rgb * vDiffuse.a;

    c += road(R);

    // SeaPS_Foam. The original's vertices take this from the Island entity's depth map under the sea, by Sea.Pena.DepthSmall.
    // Use terrain alone for shallow water so submerged hulls do not produce beach foam.
    float shore = 0.0;
    float small = 0.0;
    float big = 0.0;
    vec2 terrainUv = (vPosition.xz - terrainCenter) / 512.0 + 0.5;
    if (hasShoreMap) {
      vec2 mapUv = (vPosition.xz - shoreBounds.xy) / shoreBounds.zw + 0.5;
      if (all(greaterThan(mapUv, vec2(0.0))) && all(lessThan(mapUv, vec2(1.0)))) {
        // ISLAND.dll's height table at 0x100015cd and SEA.dll's falloff at 0x10004e9f.
        float encoded = texture2D(shoreMap, mapUv).r * 255.0;
        float bottom = encoded == 0.0 ? -20.0 : (2.0 - encoded) * (20.0 / 253.0);
        float water = vPosition.y - bottom;
        small = clamp(1.0 - water / shoreDepth, 0.0, 1.0);
        big = water < 0.0 ? 1.0 : small * bigFoam;
      }
    } else if (hasTerrainDepth && all(greaterThan(terrainUv, vec2(0.0))) && all(lessThan(terrainUv, vec2(1.0)))) {
      float terrain = texture2D(terrainDepth, terrainUv).r;
      float water = max(0.0, vPosition.y - 32.0 + terrain * 96.0);
      shore = clamp(1.0 - water / shoreDepth, 0.0, 1.0);
      shore *= shore;
      if (terrain >= 1.0) {
        // Some port meshes end at the waterline. Estimate a narrow strip from nearby terrain
        // at water level, so docks high above the sea do not cast foam onto it.
        for (int i = 0; i < 8; i++) {
          float angle = float(i) * 0.785398;
          vec2 direction = vec2(cos(angle), sin(angle)) / 512.0;
          // Use the nearest shore in each direction. Distant samples fade out, and
          // coverage accumulates from multiple directions along a continuous bank.
          float coverage = 0.0;
          for (int step = 1; step <= 3; step++) {
            float radius = float(step) * 1.5;
            float nearby = texture2D(terrainDepth, terrainUv + direction * radius).r;
            float heightGap = abs(vPosition.y - 32.0 + nearby * 96.0);
            float atWaterline = 1.0 - smoothstep(0.0, 2.0, heightGap);
            coverage = max(coverage, atWaterline * (1.0 - radius / 6.0));
          }
          shore += coverage;
        }
        shore = min(shore, 0.85);
        shore *= min(1.0, shoreDepth / 3.0);
      }
      vec2 edge = min(terrainUv, 1.0 - terrainUv);
      shore *= smoothstep(0.0, 0.08, min(edge.x, edge.y)) * (0.75 + 0.25 * sin(seaTime * 0.7 + (vPosition.x + vPosition.z) * 0.13));
    }
    // SeaPS_Foam at 0x10004d8c: the alpha from the slope to the wind, the shallows and the ships' wakes, and the
    // second picture laid over the first by how near the bed is.
    vec2 wakeUv = (vPosition.xz - wakeBounds.xy) / wakeBounds.z + 0.5;
    float wake = all(greaterThan(wakeUv, vec2(0.0))) && all(lessThan(wakeUv, vec2(1.0))) ? texture2D(wakeMap, wakeUv).r : 0.0;
    float foam = clamp(vFoam + small, 0.0, 1.0);
    foam += wake * (1.0 - foam);
    vec3 lace = texture2D(foamA, vBumpUv).rgb;
    c += mix(lace * foamColor, texture2D(foamB, vBumpUv).rgb, foamColor * big) * foam;
    // Where there is no depth map, the port's own beach.
    c += foamColor * shore * (0.35 + 0.65 * max(lace.r, max(lace.g, lace.b)));

    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }
`;
