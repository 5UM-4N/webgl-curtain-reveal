/**
 * WebGL2 GLSL Shaders for:
 * 1) Stage reveal layer (background canvas/photo, subtle 3D parallax, velocity-scaled
 *    chromatic aberration along moving seams, soft depth shadow beneath the curtains).
 * 2) Velvet Curtain layer (dynamic Verlet mesh normals + procedural FBM weave
 *    micro-normals, grazing-angle Fresnel velvet sheen, specular suppression,
 *    crease occlusion, and kinetic rim highlight).
 */
(function (global) {
  "use strict";

  const STAGE_VS = `#version 300 es
  layout(location = 0) in vec2 aPos;
  out vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }`;

  const STAGE_FS = `#version 300 es
  precision highp float;

  uniform sampler2D uBackdropTex;
  uniform vec2 uResolution;
  uniform vec2 uTexResolution;
  uniform vec2 uCursor;
  uniform float uOpen;
  uniform float uMotionEnergy;
  uniform float uTime;

  in vec2 vUv;
  out vec4 outColor;

  vec2 coverUv(vec2 uv, vec2 screenRes, vec2 texRes) {
    float sAspect = screenRes.x / max(screenRes.y, 1.0);
    float tAspect = texRes.x / max(texRes.y, 1.0);
    vec2 scale = vec2(1.0);
    if (sAspect > tAspect) {
      scale.y = tAspect / sAspect;
    } else {
      scale.x = sAspect / tAspect;
    }
    return (uv - 0.5) * scale + 0.5;
  }

  void main() {
    // Flip Y for HTML canvas/image upload
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    // Subtle 3D stage parallax + zoom settle as curtain opens
    vec2 parallax = (uCursor - 0.5) * vec2(-0.022, 0.016) * (0.25 + 0.75 * uOpen);
    float zoom = mix(1.06, 1.0, smoothstep(0.0, 1.0, uOpen));
    vec2 baseUv = coverUv((uv - 0.5) * zoom + 0.5 + parallax, uResolution, uTexResolution);

    // Motion-scaled chromatic dispersion along stage
    float ca = (0.0012 + uMotionEnergy * 0.0045) * (0.2 + 0.8 * uOpen);
    vec2 dir = normalize(baseUv - 0.5 + vec2(1e-5));
    float r = texture(uBackdropTex, clamp(baseUv + dir * ca, 0.001, 0.999)).r;
    float g = texture(uBackdropTex, clamp(baseUv, 0.001, 0.999)).g;
    float b = texture(uBackdropTex, clamp(baseUv - dir * ca, 0.001, 0.999)).b;
    vec3 col = vec3(r, g, b);

    // Stage spotlight vignette & dramatic curtain shadow cast behind closed edge
    float distCenter = length(vUv - 0.5);
    float vignette = 1.0 - smoothstep(0.35, 0.95, distCenter) * 0.42;
    float revealGlow = mix(0.28, 1.0, smoothstep(0.05, 0.85, uOpen));

    // Soft cast shadow behind curtain parting edge
    float seamX = 0.5 * (1.0 - uOpen);
    float leftEdgeShadow = smoothstep(0.0, 0.14, abs(vUv.x - (0.5 - (1.0 - seamX) * 0.5 - 0.02)));
    float shadowMask = mix(0.55 + 0.45 * leftEdgeShadow, 1.0, smoothstep(0.85, 1.0, uOpen));

    col *= vignette * revealGlow * shadowMask;
    outColor = vec4(col, 1.0);
  }`;

  const CURTAIN_VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNormal;
  layout(location = 2) in vec2 aUv;
  layout(location = 3) in float aSpeed;

  uniform vec2 uCursor;
  uniform float uSide; // -1 left, +1 right

  out vec3 vWorldPos;
  out vec3 vNormal;
  out vec2 vUv;
  out float vSpeed;
  out float vSide;

  void main() {
    vUv = aUv;
    vNormal = aNormal;
    vSpeed = aSpeed;
    vSide = uSide;

    // Perspective projection approximation (camera at z = +2.35)
    vec3 world = vec3(aPos.x, aPos.y, aPos.z);
    vWorldPos = world;
    float camZ = 2.35;
    float persp = camZ / max(0.6, camZ - world.z * 0.85);
    vec2 screenPos = world.xy * persp;
    gl_Position = vec4(screenPos, clamp(-world.z * 0.5, -0.95, 0.95), 1.0);
  }`;

  const CURTAIN_FS = `#version 300 es
  precision highp float;

  uniform vec3 uBaseColor;
  uniform vec3 uSheenColor;
  uniform vec3 uRimAccent;
  uniform vec2 uCursor;
  uniform float uMotionEnergy;
  uniform float uTime;

  in vec3 vWorldPos;
  in vec3 vNormal;
  in vec2 vUv;
  in float vSpeed;
  in float vSide;

  out vec4 outColor;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * noise(p);
      p *= 2.02;
      amp *= 0.5;
    }
    return v;
  }

  // Procedural velvet weave & micro-fiber normal perturbation
  vec3 perturbVelvetNormal(vec3 N, vec2 uv) {
    float scale = 72.0;
    float eps = 0.004;
    float nx1 = fbm((uv + vec2(eps, 0.0)) * scale);
    float nx2 = fbm((uv - vec2(eps, 0.0)) * scale);
    float ny1 = fbm((uv + vec2(0.0, eps)) * scale);
    float ny2 = fbm((uv - vec2(0.0, eps)) * scale);

    float dX = (nx1 - nx2) / (2.0 * eps);
    float dY = (ny1 - ny2) / (2.0 * eps);

    vec3 upHint = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upHint, N));
    vec3 B = cross(N, T);
    return normalize(N + (T * dX + B * dY) * 0.036);
  }

  void main() {
    vec3 N = normalize(vNormal);
    vec3 bumpedN = perturbVelvetNormal(N, vUv);

    vec3 camPos = vec3((uCursor.x - 0.5) * 0.25, (0.5 - uCursor.y) * 0.2, 2.35);
    vec3 V = normalize(camPos - vWorldPos);

    // Dynamic cursor light + top theater spotlight
    vec3 cursorLight = normalize(vec3((uCursor.x * 2.0 - 1.0) * 1.3, (1.0 - uCursor.y * 2.0) * 1.1, 1.55) - vWorldPos);
    vec3 stageLight = normalize(vec3(0.0, 1.35, 1.4) - vWorldPos);

    float NdotV = max(dot(bumpedN, V), 0.0);
    float NdotL1 = max(dot(bumpedN, stageLight), 0.0);
    float NdotL2 = max(dot(bumpedN, cursorLight), 0.0);

    // Deep fold ambient occlusion from physical Z displacement + vertical weave
    float foldAO = smoothstep(-0.22, 0.14, vWorldPos.z);
    float macroWeave = 0.88 + 0.12 * fbm(vUv * vec2(18.0, 6.0));

    // Velvet Fresnel Sheen (bright rim scatter at grazing angles, suppressed sharp specular)
    float fresnel = pow(1.0 - NdotV, 2.65);
    float sheenMask = fresnel * mix(0.45, 1.35, foldAO);

    vec3 H = normalize(cursorLight + V);
    float softSpec = pow(max(dot(bumpedN, H), 0.0), 10.0) * (0.04 + 0.09 * uMotionEnergy);

    vec3 diffuse = uBaseColor * macroWeave * mix(0.32, 1.0, foldAO) * (0.28 + 0.55 * NdotL1 + 0.42 * NdotL2);
    vec3 sheen = uSheenColor * sheenMask * (0.65 + 0.55 * NdotL2 + vSpeed * 0.45);

    // Inner curtain parting seam trim + kinetic motion glow
    float innerEdgeDist = vSide < 0.0 ? (1.0 - vUv.x) : vUv.x;
    float trimBand = smoothstep(0.022, 0.0, innerEdgeDist);
    float rimGlow = smoothstep(0.08, 0.0, innerEdgeDist) * (0.25 + vSpeed * 0.9 + uMotionEnergy * 0.5);

    // Motion-scaled chromatic dispersion shimmer on fast-moving vertices
    vec3 kineticTint = vec3(
      sin(vSpeed * 3.5 + uTime * 2.0) * 0.5 + 0.5,
      0.55,
      cos(vSpeed * 3.5 - uTime * 2.0) * 0.5 + 0.5
    ) * (vSpeed * 0.18 * uMotionEnergy);

    // Subtle top valance header shade & bottom floor hem shade
    float topValance = smoothstep(0.0, 0.05, vUv.y);
    float bottomHem = 0.85 + 0.15 * smoothstep(1.0, 0.88, vUv.y);

    vec3 color = (diffuse + sheen + vec3(softSpec) + kineticTint) * (0.72 + 0.28 * topValance) * bottomHem;
    color = mix(color, uRimAccent * (0.6 + 0.6 * NdotL1), trimBand * 0.72);
    color += uRimAccent * rimGlow * 0.26;

    // Slight subsurface alpha softening along bottom fringe
    float alpha = 1.0 - smoothstep(0.992, 1.0, vUv.y) * 0.18;
    outColor = vec4(color, alpha);
  }`;

  global.CurtainShaders = { STAGE_VS, STAGE_FS, CURTAIN_VS, CURTAIN_FS };
})(window);
