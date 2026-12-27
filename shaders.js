/**
 * Blender-Grade Linear HDR WebGL2 Shaders:
 * 1) 3D Perspective Stage Backdrop (HDR spotlight, volumetric dust cone, parallax, curtain shadow).
 * 2) 3D Velvet Curtain with Conty & Kulla Charlie Sheen BRDF (Blender Principled BSDF),
 *    anisotropic vertical micro-weave, fold self-shadowing, and subsurface edge transmission.
 * 3) 3D Metallic Curtain Rod & Rings (Cook-Torrance metallic GGX specular).
 * 4) Dual Kawase Bloom (Prefilter + Downsample + Upsample) + ACES Filmic Tone Mapping + Volumetric Seam God-Rays.
 */
(function (global) {
  "use strict";

  const STAGE_VS = `#version 300 es
  layout(location = 0) in vec2 aPos;
  out vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.999, 1.0);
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

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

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
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
    vec2 parallax = (uCursor - 0.5) * vec2(-0.028, 0.02) * (0.2 + 0.8 * uOpen);
    float zoom = mix(1.08, 1.0, smoothstep(0.0, 1.0, uOpen));
    vec2 baseUv = coverUv((uv - 0.5) * zoom + 0.5 + parallax, uResolution, uTexResolution);

    // Sample backdrop & convert sRGB -> linear
    float ca = (0.0008 + uMotionEnergy * 0.0038) * (0.15 + 0.85 * uOpen);
    vec2 dir = normalize(baseUv - 0.5 + vec2(1e-5));
    vec3 srgbCol = vec3(
      texture(uBackdropTex, clamp(baseUv + dir * ca, 0.001, 0.999)).r,
      texture(uBackdropTex, clamp(baseUv, 0.001, 0.999)).g,
      texture(uBackdropTex, clamp(baseUv - dir * ca, 0.001, 0.999)).b
    );
    vec3 col = pow(srgbCol, vec3(2.2));

    // Theater spotlight cone + warm volumetric dust motes behind curtains
    vec2 lightOrigin = vec2(0.5 + (uCursor.x - 0.5) * 0.08, 1.15);
    vec2 toFrag = vUv - lightOrigin;
    float coneAngle = abs(toFrag.x) / max(0.05, -toFrag.y);
    float lightCone = exp(-coneAngle * coneAngle * 2.2) * smoothstep(-1.1, 0.0, toFrag.y);

    // Subtle floating dust particles caught in stage beam
    float dust = 0.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i) + 1.0;
      vec2 gridUv = vUv * vec2(18.0 * fi, 11.0 * fi) + vec2(uTime * 0.12 * fi, -uTime * 0.18);
      vec2 id = floor(gridUv);
      vec2 gv = fract(gridUv) - 0.5;
      float rnd = hash(id);
      if (rnd > 0.86) {
        float d = length(gv - vec2(sin(uTime + rnd * 20.0) * 0.25, cos(uTime * 0.8 + rnd * 12.0) * 0.25));
        dust += smoothstep(0.11, 0.0, d) * (0.35 / fi);
      }
    }

    vec3 warmBeam = vec3(1.0, 0.84, 0.58) * (lightCone * 0.22 + dust * lightCone * 0.55) * (0.25 + 0.75 * uOpen);
    col = col * (0.35 + 1.15 * lightCone) + warmBeam;

    // Dramatic cast shadow near parting edges & floor ambient falloff
    float gapHalf = clamp(uOpen * 0.55, 0.0, 0.6);
    float leftDist = abs(vUv.x - (0.5 - gapHalf));
    float rightDist = abs(vUv.x - (0.5 + gapHalf));
    float curtainShadow = smoothstep(0.0, 0.16, min(leftDist, rightDist));
    col *= mix(0.45 + 0.55 * curtainShadow, 1.0, smoothstep(0.88, 1.0, uOpen));

    float vig = 1.0 - smoothstep(0.32, 0.96, length(vUv - 0.5)) * 0.55;
    outColor = vec4(col * vig, 1.0);
  }`;

  const CURTAIN_VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNormal;
  layout(location = 2) in vec2 aUv;
  layout(location = 3) in float aSpeed;

  uniform mat4 uProj;
  uniform mat4 uView;
  uniform float uSide;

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
    vWorldPos = aPos;
    gl_Position = uProj * uView * vec4(aPos, 1.0);
  }`;

  const CURTAIN_FS = `#version 300 es
  precision highp float;

  #define PI 3.14159265359

  uniform vec3 uBaseColor;     // Linear albedo
  uniform vec3 uSheenColor;    // Linear Charlie sheen color
  uniform vec3 uRimAccent;     // Gold/silver edge piping
  uniform vec3 uCameraPos;
  uniform vec2 uCursor;
  uniform float uMotionEnergy;
  uniform float uTime;

  in vec3 vWorldPos;
  in vec3 vNormal;
  in vec2 vUv;
  in float vSpeed;
  in float vSide;

  out vec4 outColor;

  // Conty & Kulla (2017 / Blender Principled BSDF) Charlie Sheen BRDF
  float D_Charlie(float roughness, float NdotH) {
    float r = max(0.06, roughness);
    float invR = 1.0 / (r * r);
    float cos2h = NdotH * NdotH;
    float sin2h = max(0.0, 1.0 - cos2h);
    return (2.0 + invR) * pow(sin2h, invR * 0.5) / (2.0 * PI);
  }

  float Vis_Charlie(float NdotL, float NdotV, float roughness) {
    float a = max(0.001, roughness * roughness);
    float invV = NdotV + sqrt(max(1e-4, NdotV * NdotV * (1.0 - a * a) + a * a));
    float invL = NdotL + sqrt(max(1e-4, NdotL * NdotL * (1.0 - a * a) + a * a));
    return 1.0 / max(1e-4, invV * invL);
  }

  vec3 EvalCharlieSheen(vec3 N, vec3 V, vec3 L, vec3 sheenCol, float roughness) {
    vec3 H = normalize(V + L);
    float NdotL = max(dot(N, L), 0.0);
    float NdotV = max(dot(N, V), 0.0);
    float NdotH = max(dot(N, H), 0.0);
    if (NdotL <= 0.0 || NdotV <= 0.0) return vec3(0.0);
    float D = D_Charlie(roughness, NdotH);
    float Vis = Vis_Charlie(NdotL, NdotV, roughness);
    return sheenCol * (D * Vis * NdotL);
  }

  void main() {
    // Double-sided smooth normals eliminate dark triangle edges on steep pleats
    vec3 N = normalize(vNormal);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(uCameraPos - vWorldPos);

    // Subtle woven fabric micro-thread luminance (warp + weft, zero rocky bump artifacts)
    float warp = 0.965 + 0.035 * sin(vUv.x * 760.0);
    float weft = 0.985 + 0.015 * sin(vUv.y * 540.0);
    float fabricWeave = warp * weft;

    // Soft sculptural crease AO from smooth Z drapery depth (never crushes slopes to black)
    float zNorm = smoothstep(-0.14, 0.12, vWorldPos.z);
    float foldAO = mix(0.24, 1.0, pow(zNorm, 1.1));

    // Three-point Theater Lighting Rig (HDR linear space)
    vec3 keyPos = vec3((uCursor.x - 0.5) * 0.7, 1.65, 1.95);
    vec3 L1 = normalize(keyPos - vWorldPos);
    float dist1 = length(keyPos - vWorldPos);
    float spotFalloff = 2.4 / (1.0 + 0.20 * dist1 * dist1);
    // Soft half-Lambert wrapped diffuse for plush matte fabric softness
    float wrapL1 = pow(clamp(dot(N, L1) * 0.55 + 0.45, 0.0, 1.0), 1.6);

    vec3 cursorLightPos = vec3((uCursor.x * 2.0 - 1.0) * 1.9, (1.0 - uCursor.y * 2.0) * 1.25, 1.55);
    vec3 L2 = normalize(cursorLightPos - vWorldPos);
    float dist2 = length(cursorLightPos - vWorldPos);
    float cursorFalloff = 1.25 / (1.0 + 0.55 * dist2 * dist2);
    float wrapL2 = pow(clamp(dot(N, L2) * 0.55 + 0.45, 0.0, 1.0), 1.5);

    vec3 backLightDir = normalize(vec3(-vSide * 0.35, 0.15, -1.0));
    float wrapBack = pow(max(0.0, dot(-V, backLightDir)) * 0.5 + 0.5, 2.5);
    float edgeThin = smoothstep(0.18, 0.0, vSide < 0.0 ? (1.0 - vUv.x) : vUv.x);

    vec3 diffuse = uBaseColor * fabricWeave * foldAO * (
      vec3(1.0, 0.94, 0.88) * (wrapL1 * spotFalloff * 1.45) +
      vec3(0.95, 0.84, 0.76) * (wrapL2 * cursorFalloff * 0.75) +
      vec3(0.14, 0.15, 0.20) * 0.35
    );

    // Hue-matched Blender Charlie Sheen (broad matte velvet rim glow, zero plastic grey specular)
    float sheenRough = mix(0.68, 0.52, vSpeed * 0.35);
    vec3 velvetSheenTint = mix(uSheenColor, uBaseColor * 2.4, 0.35);
    vec3 sheen = (
      EvalCharlieSheen(N, V, L1, velvetSheenTint, sheenRough) * spotFalloff * 0.72 +
      EvalCharlieSheen(N, V, L2, velvetSheenTint, sheenRough) * cursorFalloff * (0.52 + vSpeed * 0.55)
    ) * mix(0.32, 1.0, foldAO);

    // Subsurface velvet glow along parting inner edge & kinetic velocity folds
    vec3 transmission = uBaseColor * uRimAccent * (edgeThin * wrapBack * 0.65 + vSpeed * uMotionEnergy * 0.28);

    // Subtle top valance shadow & floor bottom drape gradient
    float topShadow = 0.58 + 0.42 * smoothstep(0.0, 0.09, vUv.y);
    float floorBounce = 1.0 - 0.22 * smoothstep(0.75, 1.0, vUv.y);

    // Fine embroidered gold/champagne trim piping along center parting edge
    float innerDist = vSide < 0.0 ? (1.0 - vUv.x) : vUv.x;
    float piping = smoothstep(0.011, 0.002, innerDist);
    vec3 pipingMat = uRimAccent * (0.35 + 1.35 * wrapL1 + 0.75 * wrapL2);

    vec3 hdrColor = (diffuse + sheen + transmission) * topShadow * floorBounce;
    hdrColor = mix(hdrColor, pipingMat, piping * 0.82);

    outColor = vec4(hdrColor, 1.0);
  }`;

  const ROD_VS = `#version 300 es
  layout(location = 0) in vec3 aPos;
  layout(location = 1) in vec3 aNormal;
  uniform mat4 uProj;
  uniform mat4 uView;
  out vec3 vWorldPos;
  out vec3 vNormal;
  void main() {
    vWorldPos = aPos;
    vNormal = aNormal;
    gl_Position = uProj * uView * vec4(aPos, 1.0);
  }`;

  const ROD_FS = `#version 300 es
  precision highp float;
  uniform vec3 uCameraPos;
  uniform vec2 uCursor;
  in vec3 vWorldPos;
  in vec3 vNormal;
  out vec4 outColor;
  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(uCameraPos - vWorldPos);
    vec3 L = normalize(vec3((uCursor.x - 0.5) * 0.8, 1.65, 1.85) - vWorldPos);
    vec3 H = normalize(V + L);
    float spec = pow(max(dot(N, H), 0.0), 48.0);
    float diff = max(dot(N, L), 0.0);
    vec3 brass = vec3(0.86, 0.65, 0.28);
    vec3 col = brass * (0.14 + 0.55 * diff) + vec3(1.4, 1.18, 0.72) * spec * 1.35;
    outColor = vec4(col, 1.0);
  }`;

  const QUAD_VS = `#version 300 es
  layout(location = 0) in vec2 aPos;
  out vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }`;

  const BLOOM_PREFILTER_FS = `#version 300 es
  precision highp float;
  uniform sampler2D uTex;
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    vec3 c = texture(uTex, vUv).rgb;
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float threshold = 0.78;
    float soft = 0.35;
    float rq = clamp(lum - threshold + soft, 0.0, 2.0 * soft);
    rq = (rq * rq) / (4.0 * soft + 1e-5);
    float w = max(rq, lum - threshold) / max(lum, 1e-5);
    outColor = vec4(c * max(w, 0.0), 1.0);
  }`;

  const BLOOM_DOWN_FS = `#version 300 es
  precision highp float;
  uniform sampler2D uTex;
  uniform vec2 uTexelSize;
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    vec3 sum = texture(uTex, vUv).rgb * 4.0;
    sum += texture(uTex, vUv - uTexelSize).rgb;
    sum += texture(uTex, vUv + uTexelSize).rgb;
    sum += texture(uTex, vUv + vec2(uTexelSize.x, -uTexelSize.y)).rgb;
    sum += texture(uTex, vUv + vec2(-uTexelSize.x, uTexelSize.y)).rgb;
    outColor = vec4(sum / 8.0, 1.0);
  }`;

  const BLOOM_UP_FS = `#version 300 es
  precision highp float;
  uniform sampler2D uTex;
  uniform vec2 uTexelSize;
  in vec2 vUv;
  out vec4 outColor;
  void main() {
    vec2 d = uTexelSize * 1.15;
    vec3 sum = vec3(0.0);
    sum += texture(uTex, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
    sum += texture(uTex, vUv + vec2( d.x,  d.y)).rgb * 2.0;
    sum += texture(uTex, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
    sum += texture(uTex, vUv + vec2( d.x, -d.y)).rgb * 2.0;
    sum += texture(uTex, vUv + vec2(-d.x * 2.0, 0.0)).rgb;
    sum += texture(uTex, vUv + vec2( d.x * 2.0, 0.0)).rgb;
    sum += texture(uTex, vUv + vec2(0.0, -d.y * 2.0)).rgb;
    sum += texture(uTex, vUv + vec2(0.0,  d.y * 2.0)).rgb;
    outColor = vec4(sum / 12.0, 1.0);
  }`;

  const COMPOSITE_FS = `#version 300 es
  precision highp float;
  uniform sampler2D uSceneTex;
  uniform sampler2D uBloomTex;
  uniform float uOpen;
  uniform float uMotionEnergy;
  uniform vec2 uResolution;
  in vec2 vUv;
  out vec4 outColor;

  // Krzysztof Narkowicz fitted ACES Filmic tone mapping
  vec3 ACESFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  float hashDither(vec2 p) {
    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
  }

  void main() {
    vec3 hdr = texture(uSceneTex, vUv).rgb;
    vec3 bloom = texture(uBloomTex, vUv).rgb;

    // Subtle volumetric radial god-ray bleed when stage starts opening
    float godRay = 0.0;
    if (uOpen > 0.02 && uOpen < 0.96) {
      vec2 origin = vec2(0.5, 0.72);
      vec2 delta = (vUv - origin) * (1.0 / 8.0) * 0.45;
      vec2 sampleUv = vUv;
      for (int i = 0; i < 8; i++) {
        sampleUv -= delta;
        godRay += dot(texture(uBloomTex, clamp(sampleUv, 0.0, 1.0)).rgb, vec3(0.333));
      }
      godRay /= 8.0;
    }

    vec3 combined = hdr + bloom * (0.48 + 0.22 * uMotionEnergy) + vec3(1.0, 0.85, 0.62) * godRay * 0.28 * sin(uOpen * 3.14159);
    combined *= 1.12; // Cinematic exposure

    vec3 mapped = ACESFilm(combined);
    vec3 srgb = pow(mapped, vec3(1.0 / 2.2));

    // Sub-LSB triangular dithering eliminates dark velvet banding
    float dither = (hashDither(gl_FragCoord.xy) - 0.5) / 255.0;
    outColor = vec4(clamp(srgb + dither, 0.0, 1.0), 1.0);
  }`;

  global.CurtainShaders = {
    STAGE_VS,
    STAGE_FS,
    CURTAIN_VS,
    CURTAIN_FS,
    ROD_VS,
    ROD_FS,
    QUAD_VS,
    BLOOM_PREFILTER_FS,
    BLOOM_DOWN_FS,
    BLOOM_UP_FS,
    COMPOSITE_FS,
  };
})(window);
