export const AURORA_SKY_VERTEX = /* glsl */ `
  varying vec3 vWorldPosition;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const AURORA_SKY_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform vec3 uBaseColor;
  uniform vec3 uAccentA;
  uniform vec3 uAccentB;
  uniform float uMode; // 0=minimal, 1=aurora, 2=cosmic, 3=geometric, 4=atmospheric
  uniform float uStarDensity;
  uniform float uAuroraSpeed;

  varying vec3 vWorldPosition;
  varying vec2 vUv;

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

  void main() {
    vec3 dir = normalize(vWorldPosition);
    float elev = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = uBaseColor;

    if (uMode > 0.5 && uMode < 1.5) {
      // Aurora curtains
      float t = uTime * 0.18 * uAuroraSpeed;
      float band1 = sin(dir.x * 4.5 + t + noise(dir.xz * 3.0 + t) * 2.5);
      float band2 = cos(dir.z * 3.5 - t * 0.7 + noise(dir.xy * 4.0 - t) * 2.0);
      float auroraMask = smoothstep(0.05, 0.65, elev) * (1.0 - smoothstep(0.65, 0.98, elev));
      float ribbon = pow(clamp(0.5 + 0.5 * band1 * band2, 0.0, 1.0), 2.2) * auroraMask;
      col += mix(uAccentA, uAccentB, 0.5 + 0.5 * sin(dir.x * 2.0 + t)) * ribbon * 0.55;
    } else if (uMode >= 1.5 && uMode < 2.5) {
      // Cosmic nebula
      float n = noise(dir.xy * 5.0 + uTime * 0.03);
      float n2 = noise(dir.yz * 9.0 - uTime * 0.02);
      col += uAccentA * pow(n, 3.0) * 0.45 + uAccentB * pow(n2, 3.5) * 0.35;
    } else if (uMode >= 3.5) {
      // Atmospheric horizon glow
      float horizon = exp(-abs(dir.y) * 5.0);
      col += mix(uAccentA, uAccentB, elev) * horizon * 0.38;
    }

    // Subtle crisp starfield for cosmic & aurora
    if (uMode >= 0.5 && uMode < 2.5 && uStarDensity > 0.01) {
      vec2 grid = floor(dir.xy * 180.0 + dir.z * 90.0);
      float s = hash(grid);
      float threshold = 1.0 - clamp(uStarDensity * 0.012, 0.001, 0.04);
      if (s > threshold) {
        float twinkle = 0.6 + 0.4 * sin(uTime * 2.4 + s * 100.0);
        col += vec3(0.88, 0.92, 1.0) * twinkle * 0.75;
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

export const NOTE_RECT_VERTEX = /* glsl */ `
  attribute float aNoteOpacity;
  attribute vec4 aNoteNotch;
  attribute vec2 aQuadSign;
  attribute vec2 aArcDir;
  attribute float aZSign;
  attribute float aFaceKind;
  attribute vec4 aNotchRole;
  attribute vec2 aSideNormal;

  uniform float uWhiteKeyBorderRadius;
  uniform float uBlackKeyBorderRadius;
  uniform float uViewportScale;
  uniform float uViewportHeight;

  varying vec2 vPosXY;
  varying float vPosZ;
  varying vec2 vHalfSize;
  varying float vHalfDepth;
  varying float vRadius;
  varying vec2 vTopCenter;
  varying vec2 vTopHalf;
  varying vec2 vBotCenter;
  varying vec2 vBotHalf;
  varying float vBotRadius;
  varying float vHasBot;
  varying float vFaceKind;
  varying vec3 vWorldNormal;
  varying vec3 vNoteColor;
  varying float vNoteOpacity;

  void main() {
    vNoteOpacity = aNoteOpacity;
    vFaceKind = aFaceKind;

    #ifdef USE_INSTANCING_COLOR
      vNoteColor = instanceColor;
    #else
      vNoteColor = vec3(0.55, 0.36, 0.96);
    #endif

    vec3 instScale = vec3(1.0);
    vec3 instPos = vec3(0.0);
    mat3 instRot = mat3(1.0);
    #ifdef USE_INSTANCING
      vec3 col0 = instanceMatrix[0].xyz;
      vec3 col1 = instanceMatrix[1].xyz;
      vec3 col2 = instanceMatrix[2].xyz;
      instScale = vec3(
        max(length(col0), 0.0001),
        max(length(col1), 0.0001),
        max(length(col2), 0.0001)
      );
      instPos = instanceMatrix[3].xyz;
      instRot = mat3(col0 / instScale.x, col1 / instScale.y, col2 / instScale.z);
    #endif

    vec2 halfSize = max(instScale.xy * 0.5, vec2(0.0001));
    float halfDepth = max(instScale.z * 0.5, 0.0001);

    vec3 viewCenter = (modelViewMatrix * vec4(instPos, 1.0)).xyz;
    float clipW = (projectionMatrix * vec4(viewCenter, 1.0)).w;
    float worldPerLogicalPx =
      (2.0 * max(0.01, clipW)) /
      (max(1.0, uViewportHeight) * max(0.0001, projectionMatrix[1][1])) *
      uViewportScale;

    float leftInset = clamp(aNoteNotch.x, 0.0, 0.495);
    float rightInset = clamp(aNoteNotch.y, 0.0, 0.495);
    float wingLift = clamp(aNoteNotch.z, 0.0, 1.0);

    bool hasLeftNotch = (leftInset > 0.0001) && (wingLift > 0.0001);
    bool hasRightNotch = (rightInset > 0.0001) && (wingLift > 0.0001);
    bool hasBot = hasLeftNotch || hasRightNotch;

    float xLo = -halfSize.x;
    float xRo = halfSize.x;
    float xLi = -halfSize.x + leftInset * instScale.x;
    float xRi = halfSize.x - rightInset * instScale.x;
    float xBotL = hasLeftNotch ? xLi : xLo;
    float xBotR = hasRightNotch ? xRi : xRo;

    float yBot = -halfSize.y;
    float yTop = halfSize.y;
    float ySplit = hasBot ? (-halfSize.y + wingLift * instScale.y) : yBot;

    float noteBorderRadius = aNoteNotch.w > 0.5 ? uBlackKeyBorderRadius : uWhiteKeyBorderRadius;
    float rBase = noteBorderRadius * worldPerLogicalPx;
    float topHalfH = max(0.0, 0.5 * (yTop - ySplit));
    float botHalfW = max(0.0, 0.5 * (xBotR - xBotL));
    float botHalfH = max(0.0, 0.5 * (ySplit - yBot));

    float rTop = clamp(rBase, 0.0, min(halfSize.x, topHalfH));
    float rL_topBot = hasLeftNotch
      ? min(rTop, max(0.0, xLi - xLo))
      : (hasRightNotch ? 0.0 : rTop);
    float rR_topBot = hasRightNotch
      ? min(rTop, max(0.0, xRo - xRi))
      : (hasLeftNotch ? 0.0 : rTop);
    float rBot = hasBot ? clamp(rBase, 0.0, min(botHalfW, botHalfH)) : 0.0;

    float xTopBotL = hasBot ? xBotL : (xLo + rTop);
    float xTopBotR = hasBot ? xBotR : (xRo - rTop);

    float axRole = aNotchRole.x;
    float ayRole = aNotchRole.y;
    float rKind = aNotchRole.z;

    float anchorX = 0.0;
    if (axRole < -1.5) {
      anchorX = xLo;
    } else if (axRole < -0.5) {
      anchorX = xTopBotL;
    } else if (axRole > 1.5) {
      anchorX = xRo;
    } else if (axRole > 0.5) {
      anchorX = xTopBotR;
    } else if (ayRole < -1.5) {
      anchorX = 0.5 * (xBotL + xBotR);
    }

    float anchorY = ySplit;
    if (ayRole < -1.5) {
      anchorY = 0.5 * (yBot + ySplit);
    } else if (ayRole < -0.5) {
      anchorY = yBot;
    } else if (ayRole > 1.5) {
      anchorY = 0.5 * (ySplit + yTop);
    } else if (ayRole > 0.5) {
      anchorY = yTop;
    }

    float r = 0.0;
    if (rKind > 3.5) {
      r = rBot;
    } else if (rKind > 2.5) {
      r = rR_topBot;
    } else if (rKind > 1.5) {
      r = rL_topBot;
    } else if (rKind > 0.5) {
      r = rTop;
    }

    vec2 posXY = vec2(
      anchorX + aQuadSign.x * (aArcDir.x - 1.0) * r,
      anchorY + aQuadSign.y * (aArcDir.y - 1.0) * r
    );
    float posZ = aZSign * halfDepth;

    vPosXY = posXY;
    vPosZ = posZ;
    vHalfSize = halfSize;
    vHalfDepth = halfDepth;
    vRadius = rTop;
    vTopCenter = vec2(0.0, 0.5 * (ySplit + yTop));
    vTopHalf = vec2(halfSize.x, max(0.0001, topHalfH));
    vBotCenter = vec2(0.5 * (xBotL + xBotR), 0.0);
    vBotHalf = vec2(max(0.0001, botHalfW), halfSize.y);
    vBotRadius = clamp(rBase, 0.0, min(vBotHalf.x, vBotHalf.y));
    vHasBot = hasBot ? 1.0 : 0.0;

    vec3 localNormal;
    if (aFaceKind > 0.5) {
      localNormal = vec3(0.0, 0.0, 1.0);
    } else if (aFaceKind < -0.5) {
      localNormal = vec3(0.0, 0.0, -1.0);
    } else if (aNotchRole.w > 1.5) {
      localNormal = vec3(aSideNormal, 0.0);
    } else {
      vec2 nXY = aQuadSign * aArcDir;
      float nLen = length(nXY);
      localNormal = vec3(nLen > 0.0001 ? nXY / nLen : vec2(0.0, 1.0), 0.0);
    }

    vec3 rotatedPos = instRot * vec3(posXY, posZ) + instPos;
    vec3 worldNormal = instRot * localNormal;
    vWorldNormal = normalize(mat3(modelMatrix) * worldNormal);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(rotatedPos, 1.0);
  }
`;

export const NOTE_RECT_FRAGMENT = /* glsl */ `
  uniform float uIs2D;
  uniform float uBackgroundMode; // 0.0 = note color, 1.0 = custom background color
  uniform vec3 uBackgroundColor;
  uniform float uBackgroundOpacity;
  uniform float uBorderWidth; // logical px (0 = no border)
  uniform float uBorderColorMode; // 0.0 = note color, 1.0 = custom border color
  uniform vec3 uBorderColor;
  uniform float uBorderOpacity;
  uniform float uGlowIntensity;
  uniform float uViewportScale;

  varying vec2 vPosXY;
  varying float vPosZ;
  varying vec2 vHalfSize;
  varying float vHalfDepth;
  varying float vRadius;
  varying vec2 vTopCenter;
  varying vec2 vTopHalf;
  varying vec2 vBotCenter;
  varying vec2 vBotHalf;
  varying float vBotRadius;
  varying float vHasBot;
  varying float vFaceKind;
  varying vec3 vWorldNormal;
  varying vec3 vNoteColor;
  varying float vNoteOpacity;

  void main() {
    if (uIs2D > 0.5 && vFaceKind < 0.5) discard;

    float borderMask = 0.0;
    if (uBorderWidth > 0.001) {
      if (abs(vFaceKind) > 0.5) {
        vec2 qTop = abs(vPosXY - vTopCenter) - (vTopHalf - vec2(vRadius));
        float sdfTop = length(max(qTop, 0.0)) + min(max(qTop.x, qTop.y), 0.0) - vRadius;
        float sdfOutside = sdfTop;
        if (vHasBot > 0.5) {
          vec2 qBot = abs(vPosXY - vBotCenter) - (vBotHalf - vec2(vBotRadius));
          float sdfBot = length(max(qBot, 0.0)) + min(max(qBot.x, qBot.y), 0.0) - vBotRadius;
          sdfOutside = min(sdfTop, sdfBot);
        }
        float distFromEdge = max(0.0, -sdfOutside);

        float maxHalf = min(vHalfSize.x, vHalfSize.y);
        float gradLen = clamp(
          length(vec2(dFdx(distFromEdge), dFdy(distFromEdge))),
          0.0005,
          maxHalf * 0.35
        );
        float bw = min(uBorderWidth * uViewportScale * gradLen, maxHalf * 0.92);
        float aa = max(gradLen * 0.75, 0.0001);
        borderMask = 1.0 - smoothstep(max(0.0, bw - aa), bw + aa, distFromEdge);
      } else {
        float distFromZEdge = max(0.0, vHalfDepth - abs(vPosZ));
        float gradLen = clamp(
          length(vec2(dFdx(distFromZEdge), dFdy(distFromZEdge))),
          0.0005,
          vHalfDepth * 0.35
        );
        float bw = min(uBorderWidth * uViewportScale * gradLen, vHalfDepth * 0.92);
        float aa = max(gradLen * 0.75, 0.0001);
        borderMask = 1.0 - smoothstep(max(0.0, bw - aa), bw + aa, distFromZEdge);
      }
    }

    vec3 bgCol = mix(vNoteColor, uBackgroundColor, uBackgroundMode);
    vec3 borderCol = mix(vNoteColor, uBorderColor, uBorderColorMode);

    float bgA = clamp(uBackgroundOpacity, 0.0, 1.0) * vNoteOpacity;
    float bdA = borderMask * clamp(uBorderOpacity, 0.0, 1.0) * vNoteOpacity;

    float outA = bdA + bgA * (1.0 - bdA);
    if (outA < 0.01) discard;

    vec3 outRGB = (borderCol * bdA + bgCol * bgA * (1.0 - bdA)) / outA;

    if (uIs2D < 0.5) {
      vec3 lightDir = normalize(vec3(0.35, 0.85, 0.55));
      float ndotl = max(dot(normalize(vWorldNormal), lightDir), 0.0);
      float shade = 0.74 + 0.26 * ndotl;
      outRGB *= shade;
    }

    float glowBoost = 1.0 + max(0.0, uGlowIntensity - 1.0) * 0.14;
    outRGB *= glowBoost;

    gl_FragColor = vec4(outRGB, outA);
    #include <colorspace_fragment>
  }
`;

export const BG_2D_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const BG_2D_FRAGMENT = /* glsl */ `
  uniform vec3 uBgColor;
  uniform float uBgOpacity;
  uniform float uHasImage;
  uniform sampler2D uImageTex;
  uniform float uImageOpacity;
  uniform float uPlaneAspect;
  uniform float uTexAspect;
  uniform float uFitMode; // 0=cover, 1=contain, 2=stretch

  varying vec2 vUv;

  void main() {
    vec2 centered = vUv - 0.5;
    vec2 sampleUv = vUv;
    float safePlane = max(0.001, uPlaneAspect);
    float safeTex = max(0.001, uTexAspect);

    if (uFitMode < 0.5) {
      if (safePlane > safeTex) {
        centered.y *= safeTex / safePlane;
      } else {
        centered.x *= safePlane / safeTex;
      }
      sampleUv = centered + 0.5;
    } else if (uFitMode < 1.5) {
      if (safePlane > safeTex) {
        centered.x *= safePlane / safeTex;
      } else {
        centered.y *= safeTex / safePlane;
      }
      sampleUv = centered + 0.5;
    }

    float inBounds =
      step(0.0, sampleUv.x) * step(sampleUv.x, 1.0) *
      step(0.0, sampleUv.y) * step(sampleUv.y, 1.0);

    vec3 col = uBgColor;
    if (uHasImage > 0.5 && inBounds > 0.5) {
      vec4 texel = texture2D(uImageTex, clamp(sampleUv, 0.0, 1.0));
      float imgAlpha = clamp(uImageOpacity, 0.0, 1.0) * texel.a;
      col = mix(col, texel.rgb, imgAlpha);
    }

    col *= clamp(uBgOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;
