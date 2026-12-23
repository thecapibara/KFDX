/**
 * VideoShaderRenderer v15 — Single-Pass 1x-Temporal Cinema Processor & RDX Labs Engine
 *
 * Key Performance Breakthroughs (v15):
 * 1. Single-Pass 1x `sampleBoosted(uv)` Motion-Protected Delta Architecture:
 *    - Evaluates temporal interpolation (`Smooth` or `Flow 60`) EXACTLY ONCE per pixel (instead of 7x-16x!),
 *      eliminating both multi-FBO memory round-trips and combinatorial texture-fetch explosions.
 *    - Computes `Edge-HD` / `Anime4K-Fast`, `CAS`, `Stochastic Blue-Noise Deband 2.0`, and `OLED HDR Contrast`
 *      using single-tap spatial deltas modulated by motion coherence (zero ghosting, 56-60 FPS in 1080p Fullscreen!).
 * 2. Odd-Width Stream Safety (`gl.UNPACK_ALIGNMENT = 1`) for Voidboost `1281x534` / cropped streams.
 * 3. Safe Deferred `WEBGL_lose_context` on real DOM unmount (`!canvas.isConnected`) so closing the player
 *    frees 100% of EGL/SHM descriptors without breaking React 19 `<StrictMode>` remounts.
 */

import { resolveLutData } from "./lutEngine";

export type VideoEnhanceMode = "off" | "deband" | "cas" | "max" | "cinema_hdr";
export type FrameBoostMode = "off" | "smooth" | "flow";
export type ResolvedUpscaleMode = "off" | "cinema" | "anime";

export interface ShaderPipelineConfig {
  enhance: VideoEnhanceMode;
  upscale: ResolvedUpscaleMode;
  frameBoost: FrameBoostMode;
  splitCompare?: boolean;
  splitComparePos?: number;
  ambilight?: boolean;
  autoCrop?: boolean;
  hdrToneMap?: boolean;
  smartVibrance?: boolean;
  filmGrain?: boolean;
  filmHalation?: boolean;
  lutPreset?: string;
  lutIntensity?: number;
  aspectMode?: string;
}

const FLOW_WIDTH = 240;
const FLOW_HEIGHT = 135;
const COARSE_WIDTH = 60;
const COARSE_HEIGHT = 34;
const AMBI_WIDTH = 32;
const AMBI_HEIGHT = 18;
const MAX_UPSCALE_WIDTH = 1920;
const MAX_UPSCALE_HEIGHT = 1080;

const IS_LINUX_SHM =
  typeof navigator !== "undefined" && /linux/i.test(navigator.userAgent || "");
const LINUX_BOOST_MAX_WIDTH = 1920;
const LINUX_BOOST_MAX_HEIGHT = 1080;

const VERTEX_SHADER_QUAD = `
attribute vec2 a_position;
attribute vec2 a_texCoord;
uniform float u_flipY;
varying vec2 v_uv;

void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_uv = vec2(a_texCoord.x, u_flipY > 0.5 ? (1.0 - a_texCoord.y) : a_texCoord.y);
}
`;

const FRAGMENT_DOWNSCALE = `
precision mediump float;
uniform sampler2D u_src;
varying vec2 v_uv;

void main() {
    vec3 c = texture2D(u_src, v_uv).rgb;
    float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(c, y);
}
`;

const FRAGMENT_OPTICAL_FLOW = `
precision mediump float;
uniform sampler2D u_prevLow;
uniform sampler2D u_currLow;
uniform sampler2D u_coarseFlow;
uniform vec2 u_lowTexel;
uniform float u_usePrior;   // 0.0 on coarse 60x34 pass, 1.0 on fine 240x135 pass
uniform float u_priorSign;  // +1.0 for forward (prev->curr), -1.0 for backward (curr->prev)
varying vec2 v_uv;

float patchDiff(vec2 uvPrev, vec2 uvCurr) {
    float c0 = abs(texture2D(u_prevLow, uvPrev).a - texture2D(u_currLow, uvCurr).a);
    float cx = abs(
        texture2D(u_prevLow, uvPrev + vec2(u_lowTexel.x, 0.0)).a -
        texture2D(u_currLow, uvCurr + vec2(u_lowTexel.x, 0.0)).a
    );
    float cy = abs(
        texture2D(u_prevLow, uvPrev + vec2(0.0, u_lowTexel.y)).a -
        texture2D(u_currLow, uvCurr + vec2(0.0, u_lowTexel.y)).a
    );
    return (c0 * 2.0 + cx + cy) * 0.25;
}

void main() {
    vec2 priorFlow = vec2(0.0);
    if (u_usePrior > 0.5) {
        vec3 cf = texture2D(u_coarseFlow, v_uv).rgb;
        // Coarse pass encodes ±5.0 coarse texels (= ±20.0 fine texels); clamp prior to ±8.0 fine texels
        priorFlow = clamp((cf.rg - 0.5) * 10.0 * 4.0 * u_priorSign, vec2(-8.0), vec2(8.0)) * cf.b;
    }

    vec2 basePrevUV = clamp(v_uv - priorFlow * u_lowTexel * 0.5, vec2(0.002), vec2(0.998));
    vec2 baseCurrUV = clamp(v_uv + priorFlow * u_lowTexel * 0.5, vec2(0.002), vec2(0.998));

    vec4 currSample = texture2D(u_currLow, baseCurrUV);
    vec4 prevSample = texture2D(u_prevLow, basePrevUV);
    vec3 currRGB = currSample.rgb;
    vec3 prevRGB = prevSample.rgb;

    float lCurr = currSample.a;
    float lPrev = prevSample.a;
    float it = lCurr - lPrev;

    float gxCurr = texture2D(u_currLow, baseCurrUV + vec2(u_lowTexel.x, 0.0)).a -
                   texture2D(u_currLow, baseCurrUV - vec2(u_lowTexel.x, 0.0)).a;
    float gyCurr = texture2D(u_currLow, baseCurrUV + vec2(0.0, u_lowTexel.y)).a -
                   texture2D(u_currLow, baseCurrUV - vec2(0.0, u_lowTexel.y)).a;
    float gxPrev = texture2D(u_prevLow, basePrevUV + vec2(u_lowTexel.x, 0.0)).a -
                   texture2D(u_prevLow, basePrevUV - vec2(u_lowTexel.x, 0.0)).a;
    float gyPrev = texture2D(u_prevLow, basePrevUV + vec2(0.0, u_lowTexel.y)).a -
                   texture2D(u_prevLow, basePrevUV - vec2(0.0, u_lowTexel.y)).a;

    float ix = (gxCurr + gxPrev) * 0.25;
    float iy = (gyCurr + gyPrev) * 0.25;

    float denom = ix * ix + iy * iy + 0.0035;
    vec2 lkDelta = clamp(vec2(-it * ix / denom, -it * iy / denom), vec2(-2.5), vec2(2.5));

    vec2 bestFlow = priorFlow;
    float bestSad = patchDiff(basePrevUV, baseCurrUV);

    // Also test zero-flow candidate on fine pass so static foreground objects stay locked during camera pans
    if (u_usePrior > 0.5) {
        float zeroSad = patchDiff(v_uv, v_uv);
        if (zeroSad + 0.003 < bestSad) {
            bestSad = zeroSad;
            bestFlow = vec2(0.0);
        }
    }

    vec2 candLk = clamp(bestFlow + lkDelta, vec2(-10.0), vec2(10.0));
    float sadLk = patchDiff(v_uv - candLk * u_lowTexel * 0.5, v_uv + candLk * u_lowTexel * 0.5);
    if (sadLk < bestSad) {
        bestSad = sadLk;
        bestFlow = candLk;
    }

    vec2 d1 = bestFlow + vec2(1.5, 0.0);
    vec2 d2 = bestFlow + vec2(-1.5, 0.0);
    vec2 d3 = bestFlow + vec2(0.0, 1.5);
    vec2 d4 = bestFlow + vec2(0.0, -1.5);

    float s1 = patchDiff(v_uv - d1 * u_lowTexel * 0.5, v_uv + d1 * u_lowTexel * 0.5);
    if (s1 + 0.004 < bestSad) { bestSad = s1; bestFlow = d1; }

    float s2 = patchDiff(v_uv - d2 * u_lowTexel * 0.5, v_uv + d2 * u_lowTexel * 0.5);
    if (s2 + 0.004 < bestSad) { bestSad = s2; bestFlow = d2; }

    float s3 = patchDiff(v_uv - d3 * u_lowTexel * 0.5, v_uv + d3 * u_lowTexel * 0.5);
    if (s3 + 0.004 < bestSad) { bestSad = s3; bestFlow = d3; }

    float s4 = patchDiff(v_uv - d4 * u_lowTexel * 0.5, v_uv + d4 * u_lowTexel * 0.5);
    if (s4 + 0.004 < bestSad) { bestSad = s4; bestFlow = d4; }

    // Wider step on coarse 60x34 pass (±3.5 coarse texels = ±14 fine texels)
    if (u_usePrior < 0.5) {
        vec2 c1 = vec2(3.5, 0.0);
        vec2 c2 = vec2(-3.5, 0.0);
        vec2 c3 = vec2(0.0, 3.5);
        vec2 c4 = vec2(0.0, -3.5);
        float sc1 = patchDiff(v_uv - c1 * u_lowTexel * 0.5, v_uv + c1 * u_lowTexel * 0.5);
        if (sc1 + 0.006 < bestSad) { bestSad = sc1; bestFlow = c1; }
        float sc2 = patchDiff(v_uv - c2 * u_lowTexel * 0.5, v_uv + c2 * u_lowTexel * 0.5);
        if (sc2 + 0.006 < bestSad) { bestSad = sc2; bestFlow = c2; }
        float sc3 = patchDiff(v_uv - c3 * u_lowTexel * 0.5, v_uv + c3 * u_lowTexel * 0.5);
        if (sc3 + 0.006 < bestSad) { bestSad = sc3; bestFlow = c3; }
        float sc4 = patchDiff(v_uv - c4 * u_lowTexel * 0.5, v_uv + c4 * u_lowTexel * 0.5);
        if (sc4 + 0.006 < bestSad) { bestSad = sc4; bestFlow = c4; }
    }

    float maxRange = (u_usePrior > 0.5) ? 10.0 : 5.0;
    bestFlow = clamp(bestFlow, vec2(-maxRange), vec2(maxRange));

    vec3 chromaDiff = abs(currRGB - prevRGB);
    float rawDiff = max(max(chromaDiff.r, chromaDiff.g), chromaDiff.b);
    float conf = (1.0 - smoothstep(0.055, 0.20, bestSad)) * (1.0 - smoothstep(0.30, 0.55, rawDiff));

    vec2 encoded = clamp(bestFlow / (maxRange * 2.0) + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(encoded.x, encoded.y, conf, 1.0);
}
`;

// SVP/MEMC-inspired 3x3 Vector Field Regularization + Forward-Backward Occlusion Check + Shear Guard:
// 1. Suppresses isolated outlier vectors on repeating grids (tile grout, blinds, fences) via consensus weighting.
// 2. Checks Forward+Backward consistency (fwd + bwd(x + fwd) ≈ 0) to detect occlusion zones behind moving heads/arms.
// 3. Measures local vector shear across the 3x3 neighborhood so straight lines stay rigid instead of bending.
const FRAGMENT_FLOW_SMOOTH = `
precision mediump float;
uniform sampler2D u_rawFlow;
uniform sampler2D u_bwdFlow;
uniform vec2 u_lowTexel;
varying vec2 v_uv;

void main() {
    vec3 s0 = texture2D(u_rawFlow, v_uv + vec2(-u_lowTexel.x, -u_lowTexel.y)).rgb;
    vec3 s1 = texture2D(u_rawFlow, v_uv + vec2( 0.0,          -u_lowTexel.y)).rgb;
    vec3 s2 = texture2D(u_rawFlow, v_uv + vec2( u_lowTexel.x, -u_lowTexel.y)).rgb;
    vec3 s3 = texture2D(u_rawFlow, v_uv + vec2(-u_lowTexel.x,  0.0         )).rgb;
    vec3 s4 = texture2D(u_rawFlow, v_uv                                      ).rgb;
    vec3 s5 = texture2D(u_rawFlow, v_uv + vec2( u_lowTexel.x,  0.0         )).rgb;
    vec3 s6 = texture2D(u_rawFlow, v_uv + vec2(-u_lowTexel.x,  u_lowTexel.y)).rgb;
    vec3 s7 = texture2D(u_rawFlow, v_uv + vec2( 0.0,           u_lowTexel.y)).rgb;
    vec3 s8 = texture2D(u_rawFlow, v_uv + vec2( u_lowTexel.x,  u_lowTexel.y)).rgb;

    // Confidence-weighted regional mean (prior)
    float wSum0 = s0.b + s1.b + s2.b + s3.b + s4.b * 1.5 + s5.b + s6.b + s7.b + s8.b + 0.001;
    vec2 meanV = (
        s0.rg * s0.b + s1.rg * s1.b + s2.rg * s2.b +
        s3.rg * s3.b + s4.rg * (s4.b * 1.5) + s5.rg * s5.b +
        s6.rg * s6.b + s7.rg * s7.b + s8.rg * s8.b
    ) / wSum0;

    // Second-pass bilateral consensus: reject outlier vectors far from the 3x3 regional prior
    float k0 = s0.b * exp(-dot(s0.rg - meanV, s0.rg - meanV) * 90.0);
    float k1 = s1.b * exp(-dot(s1.rg - meanV, s1.rg - meanV) * 90.0);
    float k2 = s2.b * exp(-dot(s2.rg - meanV, s2.rg - meanV) * 90.0);
    float k3 = s3.b * exp(-dot(s3.rg - meanV, s3.rg - meanV) * 90.0);
    float k4 = s4.b * exp(-dot(s4.rg - meanV, s4.rg - meanV) * 90.0);
    float k5 = s5.b * exp(-dot(s5.rg - meanV, s5.rg - meanV) * 90.0);
    float k6 = s6.b * exp(-dot(s6.rg - meanV, s6.rg - meanV) * 90.0);
    float k7 = s7.b * exp(-dot(s7.rg - meanV, s7.rg - meanV) * 90.0);
    float k8 = s8.b * exp(-dot(s8.rg - meanV, s8.rg - meanV) * 90.0);

    float kSum = k0 + k1 + k2 + k3 + k4 + k5 + k6 + k7 + k8 + 0.001;
    vec2 cleanV = (
        s0.rg * k0 + s1.rg * k1 + s2.rg * k2 +
        s3.rg * k3 + s4.rg * k4 + s5.rg * k5 +
        s6.rg * k6 + s7.rg * k7 + s8.rg * k8
    ) / kSum;

    // Forward-Backward consistency check (occlusion detection) at midpoint v_uv:
    // Both forward and backward passes are centered at midpoint v_uv, so fwd + bwd(v_uv) ≈ 0.
    vec2 fwdTexels = (cleanV - 0.5) * 20.0;
    vec2 bwdEnc = texture2D(u_bwdFlow, v_uv).rg;
    vec2 bwdTexels = (bwdEnc - 0.5) * 20.0;
    float fbErr = length(fwdTexels + bwdTexels);
    float fbGuard = 1.0 - smoothstep(0.45, 1.4, fbErr);

    // Measure local vector shear/disagreement across cardinal & center neighbors
    float shear =
        length(s1.rg - s7.rg) +
        length(s3.rg - s5.rg) +
        length(s4.rg - cleanV) * 2.0;

    float shearGuard = 1.0 - smoothstep(0.018, 0.065, shear);
    float avgConf = (s1.b + s3.b + s4.b * 2.0 + s5.b + s7.b) / 6.0;
    float finalConf = clamp(avgConf * shearGuard * fbGuard, 0.0, 1.0);

    gl_FragColor = vec4(cleanV, finalConf, 1.0);
}
`;

const FRAGMENT_AMBILIGHT = `
precision mediump float;
uniform sampler2D u_src;
uniform sampler2D u_prevAmbi;
uniform float u_ambiAlpha;
uniform float u_hardBarFrac;
varying vec2 v_uv;

float luma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
    float yMin = clamp(u_hardBarFrac + 0.05, 0.05, 0.28);
    float yMax = 1.0 - yMin;
    vec2 baseUV = vec2(0.08 + v_uv.x * 0.84, mix(yMin, yMax, v_uv.y));
    vec2 minC = vec2(0.05, yMin);
    vec2 maxC = vec2(0.95, yMax);

    vec3 c0 = texture2D(u_src, baseUV).rgb;
    vec3 c1 = texture2D(u_src, clamp(baseUV + vec2( 0.08,  0.00), minC, maxC)).rgb;
    vec3 c2 = texture2D(u_src, clamp(baseUV + vec2(-0.08,  0.00), minC, maxC)).rgb;
    vec3 c3 = texture2D(u_src, clamp(baseUV + vec2( 0.00,  0.09), minC, maxC)).rgb;
    vec3 c4 = texture2D(u_src, clamp(baseUV + vec2( 0.00, -0.09), minC, maxC)).rgb;
    vec3 c5 = texture2D(u_src, clamp(baseUV + vec2( 0.06,  0.06), minC, maxC)).rgb;
    vec3 c6 = texture2D(u_src, clamp(baseUV + vec2(-0.06,  0.06), minC, maxC)).rgb;
    vec3 c7 = texture2D(u_src, clamp(baseUV + vec2( 0.06, -0.06), minC, maxC)).rgb;
    vec3 c8 = texture2D(u_src, clamp(baseUV + vec2(-0.06, -0.06), minC, maxC)).rgb;

    vec3 avg = (c0 * 2.0 + c1 + c2 + c3 + c4 + c5 + c6 + c7 + c8) / 10.0;
    float lum = luma(avg);
    float softGain = mix(0.95, 0.72, smoothstep(0.55, 0.95, lum));
    vec3 vibrant = clamp((vec3(lum) + (avg - vec3(lum)) * 1.85) * softGain, 0.0, 1.0);

    vec3 prev = texture2D(u_prevAmbi, v_uv).rgb;
    gl_FragColor = vec4(mix(prev, vibrant, u_ambiAlpha), 1.0);
}
`;

// Unified Single-Pass Shader: evaluates `sampleBoosted` ONCE per pixel (`outMotionDiff` guards spatial deltas)
const FRAGMENT_MAIN_COMPOSITE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D u_currTex;
uniform sampler2D u_prevTex;
uniform sampler2D u_flowTex;
uniform sampler2D u_ambiTex;
uniform sampler2D u_lutTex;

uniform vec2 u_texelSize;
uniform vec2 u_lowTexelSize;
uniform vec4 u_videoRect;
uniform int u_enhanceMode;    // 0: off, 1: deband, 2: cas, 3: max, 4: cinema_hdr
uniform int u_upscaleMode;    // 0: off, 1: cinema (Edge-HD), 2: anime (Anime4K-Fast)
uniform int u_boostMode;      // 0: off, 1: smooth, 2: flow
uniform int u_splitCompare;   // 0: full screen, 1: left=raw 24fps, right=enhanced
uniform float u_splitPos;     // 0.04..0.96 draggable split divider position in screen UV X
uniform int u_ambilight;      // 0: off, 1: GPU ambient glow in letterbox/pillarbox bars
uniform vec2 u_cropScale;     // (xScale, yBarFrac) for UltraWide Auto-Crop (1.0, 0.0 = off)
uniform int u_hdrToneMap;     // 0: off, 1: OLED HDR Local Contrast
uniform int u_smartVibrance;  // 0: off, 1: Smart Vibrance with Skin-Tone Guard
uniform int u_filmGrain;      // 0: off, 1: Adaptive 35mm midtone film grain
uniform int u_filmHalation;   // 0: off, 1: 35mm Film Halation (warm optical highlight scatter)
uniform float u_phase;
uniform float u_frameSeed;
uniform float u_sharpness;
uniform float u_debandThreshold;
uniform float u_hardBarFrac;
uniform float u_lutSize;
uniform float u_lutIntensity;

varying vec2 v_uv;

vec3 applyLut3D(sampler2D lutTex, vec3 c, float lutSize) {
    vec3 col = clamp(c, 0.0, 1.0);
    float maxIdx = lutSize - 1.0;
    float bPos = col.b * maxIdx;
    float b0 = floor(bPos);
    float b1 = min(maxIdx, b0 + 1.0);
    float bFrac = bPos - b0;
    float texW = lutSize * lutSize;
    float rCoord = col.r * maxIdx + 0.5;
    float v = (col.g * maxIdx + 0.5) / lutSize;
    vec3 s0 = texture2D(lutTex, vec2((b0 * lutSize + rCoord) / texW, v)).rgb;
    vec3 s1 = texture2D(lutTex, vec2((b1 * lutSize + rCoord) / texW, v)).rgb;
    return mix(s0, s1, bFrac);
}

float luma(vec3 c) {
    return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float halationTap(vec2 uv) {
    vec3 s = texture2D(u_currTex, clamp(uv, 0.0, 1.0)).rgb;
    float p = max(max(s.r, s.g), s.b);
    return smoothstep(0.76, 0.98, p) * luma(s);
}

vec3 applyFilmHalation(vec2 uv, vec3 color) {
    vec2 t1 = u_texelSize * 4.5;
    vec2 t2 = u_texelSize * 7.4246;
    float acc =
        halationTap(uv + vec2( t1.x,  0.0)) +
        halationTap(uv + vec2(-t1.x,  0.0)) +
        halationTap(uv + vec2( 0.0,   t1.y)) +
        halationTap(uv + vec2( 0.0,  -t1.y)) +
        (halationTap(uv + vec2( t2.x,  t2.y)) +
         halationTap(uv + vec2(-t2.x,  t2.y)) +
         halationTap(uv + vec2( t2.x, -t2.y)) +
         halationTap(uv + vec2(-t2.x, -t2.y))) * 0.65;

    float energy = acc / 6.6;
    vec3 glow = vec3(1.0, 0.30, 0.08) * energy * 0.30;
    return clamp(1.0 - (1.0 - color) * (1.0 - glow), 0.0, 1.0);
}

float ign(vec2 fragPos, float seed) {
    vec2 p = fragPos + vec2(seed * 5.588238, seed * 3.14159);
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec3 sampleBoostedOnce(vec2 uv, out vec3 currRaw, out float motionMag) {
    currRaw = texture2D(u_currTex, uv).rgb;
    if (u_boostMode == 0 || u_phase >= 0.985) {
        motionMag = 0.0;
        return currRaw;
    }

    vec3 prevRaw = texture2D(u_prevTex, uv).rgb;
    vec3 diff3 = abs(currRaw - prevRaw);
    motionMag = max(max(diff3.r, diff3.g), diff3.b);

    if (u_phase <= 0.015) {
        return prevRaw;
    }

    // mpv-style uniform oversample phase: holds crisp original frames for ~68% of each 24fps
    // interval and cross-fades uniformly across the cadence boundary. Never uses per-pixel
    // motionMag thresholding, which caused sharp pencil-like contour seams across moving faces.
    float oversamplePhase = smoothstep(0.34, 0.66, u_phase);
    vec3 cleanBlend = mix(prevRaw, currRaw, oversamplePhase);

    if (u_boostMode == 1) {
        return cleanBlend;
    }

    vec4 fCenter = texture2D(u_flowTex, uv);
    if (fCenter.b <= 0.25) {
        return cleanBlend;
    }
    vec2 flowUV = (fCenter.rg - 0.5) * 20.0 * u_lowTexelSize;

    vec2 uvPrev = clamp(uv - flowUV * u_phase, vec2(0.001), vec2(0.999));
    vec2 uvCurr = clamp(uv + flowUV * (1.0 - u_phase), vec2(0.001), vec2(0.999));

    vec3 wPrev = texture2D(u_prevTex, uvPrev).rgb;
    vec3 wCurr = texture2D(u_currTex, uvCurr).rgb;

    vec3 warpDiff3 = abs(wCurr - wPrev);
    float warpErr = max(max(warpDiff3.r, warpDiff3.g), warpDiff3.b);
    float rawConf = fCenter.b * (1.0 - smoothstep(0.035, 0.12, warpErr));
    float warpConf = smoothstep(0.45, 0.92, rawConf);

    vec3 warped = mix(wPrev, wCurr, u_phase);
    return mix(cleanBlend, warped, warpConf);
}

// 5-tap GPU Catmull-Rom Bicubic upsampling (Jimenez/Filmic): evaluates a 16-tap cubic kernel
// using 5 hardware bilinear taps to strip bilinear haze when upscaling 720p/1281x534 -> 1080p.
vec3 sampleCatmullRom5(vec2 uv, vec2 tx) {
    vec2 texSize = 1.0 / max(tx, vec2(0.00001));
    vec2 samplePos = uv * texSize;
    vec2 tc1 = floor(samplePos - 0.5) + 0.5;
    vec2 f = samplePos - tc1;
    vec2 f2 = f * f;
    vec2 f3 = f2 * f;

    vec2 w0 = f2 - 0.5 * (f3 + f);
    vec2 w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
    vec2 w3 = 0.5 * (f3 - f2);
    vec2 w2 = 1.0 - w0 - w1 - w3;

    vec2 w12 = w1 + w2;
    vec2 tc0 = (tc1 - 1.0) * tx;
    vec2 tc3 = (tc1 + 2.0) * tx;
    vec2 tc12 = (tc1 + w2 / max(w12, vec2(0.0001))) * tx;

    vec3 res = vec3(0.0);
    float wSum = 0.0;
    float wa = w12.x * w0.y;  res += texture2D(u_currTex, clamp(vec2(tc12.x, tc0.y),  vec2(0.001), vec2(0.999))).rgb * wa; wSum += wa;
    float wb = w0.x  * w12.y; res += texture2D(u_currTex, clamp(vec2(tc0.x,  tc12.y), vec2(0.001), vec2(0.999))).rgb * wb; wSum += wb;
    float wc = w12.x * w12.y; res += texture2D(u_currTex, clamp(vec2(tc12.x, tc12.y), vec2(0.001), vec2(0.999))).rgb * wc; wSum += wc;
    float wd = w3.x  * w12.y; res += texture2D(u_currTex, clamp(vec2(tc3.x,  tc12.y), vec2(0.001), vec2(0.999))).rgb * wd; wSum += wd;
    float we = w12.x * w3.y;  res += texture2D(u_currTex, clamp(vec2(tc12.x, tc3.y),  vec2(0.001), vec2(0.999))).rgb * we; wSum += we;
    return clamp(res / max(wSum, 0.0001), 0.0, 1.0);
}

// Luma-Guided Chroma Fix (4:2:0 Bleed Fix): uses full-resolution luma edges to snap
// subsampled 4:2:0 chroma back to the same-luma side of sharp boundaries (0 extra fetches).
vec3 applyLumaGuidedChroma(
    vec3 base,
    vec3 n,
    vec3 s,
    vec3 w,
    vec3 e,
    vec3 minRGB,
    vec3 maxRGB,
    float strength
) {
    if (strength <= 0.001) return base;

    float lC = luma(base);
    float lN = luma(n);
    float lS = luma(s);
    float lW = luma(w);
    float lE = luma(e);

    float lumaSpan = max(max(lN, lS), max(lW, lE)) - min(min(lN, lS), min(lW, lE));
    vec3 chC = base - vec3(lC);
    vec3 chN = n - vec3(lN);
    vec3 chS = s - vec3(lS);
    vec3 chW = w - vec3(lW);
    vec3 chE = e - vec3(lE);

    // Gate on real luma edges + visible chroma difference so flat/noisy areas stay untouched
    vec3 chDiffMax = max(
        max(abs(chN - chC), abs(chS - chC)),
        max(abs(chW - chC), abs(chE - chC))
    );
    float chromaSpan = max(max(chDiffMax.r, chDiffMax.g), chDiffMax.b);
    float edgeMask = smoothstep(0.055, 0.20, lumaSpan) * smoothstep(0.035, 0.14, chromaSpan);
    if (edgeMask <= 0.001) return base;

    float dN = lC - lN;
    float dS = lC - lS;
    float dW = lC - lW;
    float dE = lC - lE;

    float wN = 1.0 / (1.0 + dN * dN * 260.0);
    float wS = 1.0 / (1.0 + dS * dS * 260.0);
    float wW = 1.0 / (1.0 + dW * dW * 260.0);
    float wE = 1.0 / (1.0 + dE * dE * 260.0);
    float wSum = 0.25 + wN + wS + wW + wE;

    vec3 guidedChroma = (chC * 0.25 + chN * wN + chS * wS + chW * wW + chE * wE) / wSum;
    vec3 fixedChroma = mix(chC, guidedChroma, clamp(strength * edgeMask, 0.0, 0.85));
    return clamp(vec3(lC) + fixedChroma, minRGB, maxRGB);
}

// Single-tap spatial FSR (Catmull-Rom + RCAS) / Anime4K / CAS detail delta (0 extra sampleBoosted calls!)
vec3 computeSpatialDetailDelta(vec2 uv, vec3 c0, bool runCas) {
    if (u_upscaleMode == 0 && !runCas) {
        return vec3(0.0);
    }

    vec2 tx = u_texelSize;
    vec3 n = texture2D(u_currTex, uv + vec2(0.0, -tx.y)).rgb;
    vec3 s = texture2D(u_currTex, uv + vec2(0.0,  tx.y)).rgb;
    vec3 w = texture2D(u_currTex, uv + vec2(-tx.x, 0.0)).rgb;
    vec3 e = texture2D(u_currTex, uv + vec2( tx.x, 0.0)).rgb;

    vec3 minRGB = min(min(min(n, s), min(w, e)), c0);
    vec3 maxRGB = max(max(max(n, s), max(w, e)), c0);
    float darkGuard = smoothstep(0.025, 0.095, luma(c0));

    if (u_upscaleMode == 0) {
        float minLuma = luma(minRGB);
        float maxLuma = luma(maxRGB);
        float amp = clamp(min(minLuma, 1.0 - maxLuma) / max(maxLuma, 0.0001), 0.0, 1.0);
        float weight = -sqrt(amp) * (u_sharpness * 0.20) * darkGuard;
        vec3 casOut = clamp((c0 + weight * (n + s + w + e)) / (1.0 + 4.0 * weight), minRGB, maxRGB);
        return casOut - c0;
    }

    // Cinema Upscaler (u_upscaleMode == 1): 5-tap Catmull-Rom Bicubic + AMD FSR RCAS anti-ringing
    if (u_upscaleMode == 1) {
        vec3 bicubic = sampleCatmullRom5(uv, tx);
        float lN = luma(n), lS = luma(s), lW = luma(w), lE = luma(e);
        float lC = luma(bicubic);

        // AMD FSR RCAS noise-limited lobe calculation with flat-surface grain deadzone
        float min4 = min(min(lN, lS), min(lW, lE));
        float max4 = max(max(lN, lS), max(lW, lE));
        float detailFloor = smoothstep(0.025, 0.075, max4 - min4);
        float hitMin = min(min4, lC) / max(4.0 * max4, 0.0001);
        float hitMax = (1.0 - max(max4, lC)) / max(4.0 * min4 - 4.0, -0.0001);
        float lobe = max(-hitMin, hitMax);
        float rcasStrength = (runCas ? 0.175 : 0.145) * darkGuard * detailFloor;
        float rcasW = clamp(lobe, -rcasStrength, 0.0);

        vec3 rcasOut = (bicubic + rcasW * (n + s + w + e)) / (1.0 + 4.0 * rcasW);
        // Anti-ringing clamp with subtle midtone allowance gated by detailFloor (no skin grain "worms")
        float ringMargin = 0.008 * darkGuard * detailFloor * (1.0 - smoothstep(0.82, 0.98, lC));
        vec3 lo = max(minRGB - vec3(ringMargin), vec3(0.0));
        vec3 hi = min(maxRGB + vec3(ringMargin), vec3(1.0));
        vec3 reconstructed = clamp(rcasOut, lo, hi);
        reconstructed = applyLumaGuidedChroma(reconstructed, n, s, w, e, lo, hi, 0.42 * darkGuard);
        return reconstructed - c0;
    }

    vec3 nw = texture2D(u_currTex, uv + vec2(-tx.x, -tx.y)).rgb;
    vec3 ne = texture2D(u_currTex, uv + vec2( tx.x, -tx.y)).rgb;
    vec3 sw = texture2D(u_currTex, uv + vec2(-tx.x,  tx.y)).rgb;
    vec3 se = texture2D(u_currTex, uv + vec2( tx.x,  tx.y)).rgb;

    float lN = luma(n), lS = luma(s), lW = luma(w), lE = luma(e);
    float lNW = luma(nw), lNE = luma(ne), lSW = luma(sw), lSE = luma(se);

    float gx = (lNE + 2.0 * lE + lSE) - (lNW + 2.0 * lW + lSW);
    float gy = (lSW + 2.0 * lS + lSE) - (lNW + 2.0 * lN + lNE);

    float gradLen = sqrt(gx * gx + gy * gy);
    if (gradLen > 0.025) {
        vec2 normDir = vec2(gx, gy) / gradLen;
        float laplacian = (lN + lS + lW + lE) * 0.25 - luma(c0);
        vec2 pushOffset = normDir * tx * clamp(-laplacian * 3.2, -0.48, 0.48);
        vec3 pushed = texture2D(u_currTex, uv + pushOffset).rgb;
        float sharpBoost = (runCas ? 0.50 : 0.38) * darkGuard;
        vec3 crisp = clamp(pushed + (pushed - (n + s + w + e) * 0.25) * sharpBoost, minRGB, maxRGB);
        crisp = applyLumaGuidedChroma(crisp, n, s, w, e, minRGB, maxRGB, 0.72 * darkGuard);
        return crisp - c0;
    }
    vec3 chromaOnly = applyLumaGuidedChroma(c0, n, s, w, e, minRGB, maxRGB, 0.55 * darkGuard);
    return chromaOnly - c0;
}

vec3 applySmartVibrance(vec3 color) {
    float maxC = max(max(color.r, color.g), color.b);
    float minC = min(min(color.r, color.g), color.b);
    float sat = maxC - minC;
    float lum = luma(color);

    float lumaSafety = smoothstep(0.10, 0.26, lum) * (1.0 - smoothstep(0.80, 0.96, lum));
    if (lumaSafety <= 0.001) return color;

    float rg = color.r - color.g;
    float gb = color.g - color.b;
    float warmOrder = step(0.0, rg) * step(0.0, gb);
    float hueRatio = rg / max(sat, 0.001);
    float skinHue = 1.0 - smoothstep(0.14, 0.44, abs(hueRatio - 0.52));
    float skinMask = warmOrder * skinHue;

    float vibranceAmount = mix(0.22, 0.03, skinMask) * (1.0 - sat) * lumaSafety;
    return clamp(vec3(lum) + (color - vec3(lum)) * (1.0 + vibranceAmount), 0.0, 1.0);
}

void main() {
    vec2 vidUV = v_uv;

    if (u_ambilight == 1) {
        float barInset = (u_videoRect.w - u_videoRect.y) * u_hardBarFrac;
        vec4 effRect = vec4(
            u_videoRect.x,
            u_videoRect.y + barInset,
            u_videoRect.z,
            u_videoRect.w - barInset
        );
        bool outsideX = v_uv.x < effRect.x || v_uv.x > effRect.z;
        bool outsideY = v_uv.y < effRect.y || v_uv.y > effRect.w;
        if (outsideX || outsideY) {
            vec2 rectSpan = max(effRect.zw - effRect.xy, vec2(0.001));
            vec2 projUV = clamp((v_uv - effRect.xy) / rectSpan, vec2(0.03), vec2(0.97));

            vec3 a0 = texture2D(u_ambiTex, projUV).rgb;
            vec3 a1 = texture2D(u_ambiTex, clamp(projUV + vec2( 0.07,  0.00), vec2(0.02), vec2(0.98))).rgb;
            vec3 a2 = texture2D(u_ambiTex, clamp(projUV + vec2(-0.07,  0.00), vec2(0.02), vec2(0.98))).rgb;
            vec3 a3 = texture2D(u_ambiTex, clamp(projUV + vec2( 0.00,  0.08), vec2(0.02), vec2(0.98))).rgb;
            vec3 a4 = texture2D(u_ambiTex, clamp(projUV + vec2( 0.00, -0.08), vec2(0.02), vec2(0.98))).rgb;
            vec3 ambi = (a0 * 2.0 + a1 + a2 + a3 + a4) / 6.0;

            float dx = max(max(effRect.x - v_uv.x, 0.0), v_uv.x - effRect.z);
            float dy = max(max(effRect.y - v_uv.y, 0.0), v_uv.y - effRect.w);
            float dist = sqrt(dx * dx + dy * dy);

            float halo = exp(-dist * 5.0) * 0.78;
            if (u_lutSize >= 2.0 && u_lutIntensity > 0.001) {
                vec3 gradedAmbi = applyLut3D(u_lutTex, ambi, u_lutSize);
                ambi = mix(ambi, gradedAmbi, clamp(u_lutIntensity, 0.0, 1.0));
            }
            gl_FragColor = vec4(ambi * halo, 1.0);
            return;
        }
        vidUV = (v_uv - u_videoRect.xy) / max(u_videoRect.zw - u_videoRect.xy, vec2(0.001));
        // Trim ~0.55% (~2-3px) vertical H.264 macroblock padding when no hardcoded letterbox bars are present
        if (u_hardBarFrac < 0.01) {
            vidUV.y = mix(0.0055, 0.9945, vidUV.y);
        }
    } else if (u_cropScale.y > 0.01) {
        // UltraWide Auto-Crop: remove detected hardcoded letterbox bars with exact aspect preservation
        vidUV.y = mix(u_cropScale.y, 1.0 - u_cropScale.y, vidUV.y);
        vidUV.x = (vidUV.x - 0.5) * u_cropScale.x + 0.5;
    }

    if (u_splitCompare == 1) {
        float splitX = clamp(u_splitPos, 0.04, 0.96);
        if (v_uv.x < splitX - 0.0012) {
            gl_FragColor = vec4(texture2D(u_currTex, vidUV).rgb, 1.0);
            return;
        }
        if (v_uv.x <= splitX + 0.0012) {
            gl_FragColor = vec4(0.95, 0.24, 0.42, 1.0);
            return;
        }
    }

    vec3 c0;
    float motionMag;
    vec3 color = sampleBoostedOnce(vidUV, c0, motionMag);

    bool runDeband = (u_enhanceMode == 1 || u_enhanceMode == 3 || u_enhanceMode == 4);
    bool runCas = (u_enhanceMode == 2 || u_enhanceMode == 3 || u_enhanceMode == 4);
    bool runHdr = (u_hdrToneMap == 1 || u_enhanceMode == 4);
    bool runVibrance = (u_smartVibrance == 1 || u_enhanceMode == 4);

    // Spatial detail delta attenuated on fast-moving interpolated pixels to prevent double-edge ghosting
    float spatialCoherence = (u_boostMode == 0 || u_phase >= 0.96)
        ? 1.0
        : (1.0 - smoothstep(0.05, 0.18, motionMag));

    vec3 detailDelta = computeSpatialDetailDelta(vidUV, c0, runCas) * spatialCoherence;
    color = clamp(color + detailDelta, 0.0, 1.0);

    if (runDeband || runHdr) {
        float n1 = ign(gl_FragCoord.xy, u_frameSeed);
        float n2 = ign(gl_FragCoord.xy + vec2(19.3, 47.1), u_frameSeed);

        float radius = runDeband ? mix(2.8, 7.5, n1) : 4.5;
        float angle = runDeband ? (n2 * 6.2831853) : 0.785398;
        vec2 dirA = vec2(cos(angle), sin(angle)) * u_texelSize * radius;
        vec2 dirB = vec2(-dirA.y, dirA.x);

        vec3 s1 = texture2D(u_currTex, clamp(vidUV + dirA, vec2(0.001), vec2(0.999))).rgb;
        vec3 s2 = texture2D(u_currTex, clamp(vidUV - dirA, vec2(0.001), vec2(0.999))).rgb;
        vec3 s3 = texture2D(u_currTex, clamp(vidUV + dirB, vec2(0.001), vec2(0.999))).rgb;
        vec3 s4 = texture2D(u_currTex, clamp(vidUV - dirB, vec2(0.001), vec2(0.999))).rgb;
        vec3 wideAvg = (s1 + s2 + s3 + s4) * 0.25;

        if (runDeband) {
            vec3 maxSpan = max(max(abs(s1 - c0), abs(s2 - c0)), max(abs(s3 - c0), abs(s4 - c0)));
            float maxDiff = max(max(maxSpan.r, maxSpan.g), maxSpan.b);
            float weight = 1.0 - smoothstep(u_debandThreshold * 0.55, u_debandThreshold * 1.35, maxDiff);
            float triDither = (n1 - n2) * (0.70 / 255.0);
            color = clamp(color + (wideAvg - c0) * (weight * 0.65 * spatialCoherence) + vec3(triDither), 0.0, 1.0);
        }

        if (runHdr) {
            float pxLum = luma(color);
            if (pxLum > 0.001) {
                // Bilateral (edge-stopping) local luminance: reject neighbors across sharp silhouette
                // boundaries so dark objects against bright walls never get a glowing halo/ghosting.
                float l1 = luma(s1);
                float l2 = luma(s2);
                float l3 = luma(s3);
                float l4 = luma(s4);
                float w1 = 1.0 - smoothstep(0.035, 0.12, abs(l1 - pxLum));
                float w2 = 1.0 - smoothstep(0.035, 0.12, abs(l2 - pxLum));
                float w3 = 1.0 - smoothstep(0.035, 0.12, abs(l3 - pxLum));
                float w4 = 1.0 - smoothstep(0.035, 0.12, abs(l4 - pxLum));
                float wSum = w1 + w2 + w3 + w4;
                float localLum = (wSum > 0.01)
                    ? (l1 * w1 + l2 * w2 + l3 * w3 + l4 * w4) / wSum
                    : pxLum;

                float edgeGuard = wSum * 0.25;
                float motionGuard = (u_boostMode == 0 || u_phase >= 0.96)
                    ? 1.0
                    : (1.0 - smoothstep(0.02, 0.09, motionMag));
                float clarityMask = smoothstep(0.06, 0.18, pxLum) * (1.0 - smoothstep(0.82, 0.98, pxLum));
                float localDetail = clamp((pxLum - localLum) * 0.28 * clarityMask * edgeGuard * motionGuard, -0.035, 0.035);
                float sCurve = smoothstep(0.0, 1.0, pxLum);
                float curvedLum = mix(pxLum, sCurve, 0.13) + localDetail;
                curvedLum = curvedLum - max(0.0, curvedLum - 0.82) * 0.18;
                float ratio = clamp(curvedLum / max(pxLum, 0.001), 0.84, 1.20);
                color = clamp(color * ratio, 0.0, 1.0);
            }
        }
    }

    if (runVibrance) {
        color = applySmartVibrance(color);
    }

    if (u_filmHalation == 1) {
        color = applyFilmHalation(vidUV, color);
    }

    if (u_lutSize >= 2.0 && u_lutIntensity > 0.001) {
        vec3 graded = applyLut3D(u_lutTex, color, u_lutSize);
        color = mix(color, graded, clamp(u_lutIntensity, 0.0, 1.0));
    }

    if (u_filmGrain == 1) {
        float gLum = luma(color);
        float midMask = smoothstep(0.05, 0.22, gLum) * (1.0 - smoothstep(0.75, 0.96, gLum));
        float n1 = ign(gl_FragCoord.xy, u_frameSeed);
        float n2 = ign(gl_FragCoord.xy + vec2(17.3, 31.7), u_frameSeed + 1.37);
        float grain = (n1 + n2 - 1.0) * 0.017 * midMask;
        color = clamp(color + vec3(grain), 0.0, 1.0);
    }

    gl_FragColor = vec4(color, 1.0);
}
`;

interface PassProgram {
  program: WebGLProgram;
  aPosition: number;
  aTexCoord: number;
  uFlipY: WebGLUniformLocation | null;
}

export class VideoShaderRenderer {
  public static readonly VERSION = 23;
  public readonly version = VideoShaderRenderer.VERSION;

  private canvas: HTMLCanvasElement;
  private video: HTMLVideoElement;
  private gl: WebGLRenderingContext | null = null;

  private mainPass: PassProgram | null = null;
  private downscalePass: PassProgram | null = null;
  private flowPass: PassProgram | null = null;
  private flowSmoothPass: PassProgram | null = null;
  private ambiPass: PassProgram | null = null;
  private quadBuffer: WebGLBuffer | null = null;

  private currTexture: WebGLTexture | null = null;
  private prevTexture: WebGLTexture | null = null;
  private hasPrevFrame = false;

  private currLowTex: WebGLTexture | null = null;
  private currLowFbo: WebGLFramebuffer | null = null;
  private prevLowTex: WebGLTexture | null = null;
  private prevLowFbo: WebGLFramebuffer | null = null;
  private currCoarseTex: WebGLTexture | null = null;
  private currCoarseFbo: WebGLFramebuffer | null = null;
  private prevCoarseTex: WebGLTexture | null = null;
  private prevCoarseFbo: WebGLFramebuffer | null = null;
  private coarseFlowTex: WebGLTexture | null = null;
  private coarseFlowFbo: WebGLFramebuffer | null = null;
  private flowTex: WebGLTexture | null = null;
  private flowFbo: WebGLFramebuffer | null = null;
  private flowBwdTex: WebGLTexture | null = null;
  private flowBwdFbo: WebGLFramebuffer | null = null;
  private flowSmoothTex: WebGLTexture | null = null;
  private flowSmoothFbo: WebGLFramebuffer | null = null;
  private flowResourcesAllocated = false;

  private ambiCurrTex: WebGLTexture | null = null;
  private ambiCurrFbo: WebGLFramebuffer | null = null;
  private ambiPrevTex: WebGLTexture | null = null;
  private ambiPrevFbo: WebGLFramebuffer | null = null;
  private ambiResourcesAllocated = false;
  private ambiPrimed = false;
  // Lightweight 16x9 CPU luma signature for zero-stall scene-cut detection (~0.03ms @ 24fps)
  private sceneCutCtx: CanvasRenderingContext2D | null = null;
  private prevSceneLuma: Uint8Array | null = null;
  private sceneCutLumaBuf = new Uint8Array(144);
  private letterboxRowMaxBuf = new Uint8Array(64);
  private lastSceneScanTime = 0;
  private isSceneCutFrame = false;
  private prevTextureAllocated = false;
  // Auto-detector for hardcoded 16:9 letterbox black bars (e.g. LostFilm rips) so Ambilight paints over them
  private letterboxCtx: CanvasRenderingContext2D | null = null;
  private detectedBarFrac = 0;
  private pendingBarFrac = 0;
  private barConfirmCount = 0;
  private lastBarScanTime = 0;

  private uCurrTexLoc: WebGLUniformLocation | null = null;
  private uPrevTexLoc: WebGLUniformLocation | null = null;
  private uFlowTexLoc: WebGLUniformLocation | null = null;
  private uAmbiTexLoc: WebGLUniformLocation | null = null;
  private uLutTexLoc: WebGLUniformLocation | null = null;
  private uTexelSizeLoc: WebGLUniformLocation | null = null;
  private uLowTexelSizeLoc: WebGLUniformLocation | null = null;
  private uVideoRectLoc: WebGLUniformLocation | null = null;
  private uEnhanceModeLoc: WebGLUniformLocation | null = null;
  private uUpscaleModeLoc: WebGLUniformLocation | null = null;
  private uBoostModeLoc: WebGLUniformLocation | null = null;
  private uSplitCompareLoc: WebGLUniformLocation | null = null;
  private uSplitPosLoc: WebGLUniformLocation | null = null;
  private uAmbilightLoc: WebGLUniformLocation | null = null;
  private uCropScaleLoc: WebGLUniformLocation | null = null;
  private uHdrToneMapLoc: WebGLUniformLocation | null = null;
  private uSmartVibranceLoc: WebGLUniformLocation | null = null;
  private uFilmGrainLoc: WebGLUniformLocation | null = null;
  private uFilmHalationLoc: WebGLUniformLocation | null = null;
  private uPhaseLoc: WebGLUniformLocation | null = null;
  private uFrameSeedLoc: WebGLUniformLocation | null = null;
  private uSharpnessLoc: WebGLUniformLocation | null = null;
  private uDebandThresholdLoc: WebGLUniformLocation | null = null;
  private uHardBarFracLoc: WebGLUniformLocation | null = null;
  private uLutSizeLoc: WebGLUniformLocation | null = null;
  private uLutIntensityLoc: WebGLUniformLocation | null = null;

  private uDownSrcLoc: WebGLUniformLocation | null = null;
  private uFlowPrevLoc: WebGLUniformLocation | null = null;
  private uFlowCurrLoc: WebGLUniformLocation | null = null;
  private uFlowCoarseLoc: WebGLUniformLocation | null = null;
  private uFlowLowTexelLoc: WebGLUniformLocation | null = null;
  private uFlowUsePriorLoc: WebGLUniformLocation | null = null;
  private uFlowPriorSignLoc: WebGLUniformLocation | null = null;
  private uFlowSmoothRawLoc: WebGLUniformLocation | null = null;
  private uFlowSmoothBwdLoc: WebGLUniformLocation | null = null;
  private uFlowSmoothTexelLoc: WebGLUniformLocation | null = null;
  private uAmbiSrcLoc: WebGLUniformLocation | null = null;
  private uAmbiPrevLoc: WebGLUniformLocation | null = null;
  private uAmbiAlphaLoc: WebGLUniformLocation | null = null;
  private uAmbiHardBarLoc: WebGLUniformLocation | null = null;

  private mode: VideoEnhanceMode = "off";
  private upscaleMode: ResolvedUpscaleMode = "off";
  private frameBoostMode: FrameBoostMode = "off";
  private runtimeDowngradedFlow = false;
  private splitCompare = false;
  private splitComparePos = 0.5;
  private ambilight = false;
  private autoCrop = false;
  private hdrToneMap = false;
  private smartVibrance = false;
  private filmGrain = false;
  private filmHalation = false;
  private lutPreset = "off";
  private lutIntensity = 0.65;
  private lutTex: WebGLTexture | null = null;
  private uploadedLutId: string | null = null;
  private lutSize = 0;
  private aspectMode = "auto";
  private sharpness = 0.82;
  private debandThreshold = 0.0105;

  private animFrameId: number | null = null;
  private rvfcId: number | null = null;
  private newVideoFrameAvailable = true;
  private readyBitmap: ImageBitmap | null = null;
  private readyBitmapMediaTime = -1;
  private bitmapInFlight = false;
  private bitmapEpoch = 0;
  private isDestroyed = false;
  private isRunning = false;
  private contextLost = false;
  private listenersAttached = false;
  private hasReportedSuccess = false;

  private allocatedSrcWidth = 0;
  private allocatedSrcHeight = 0;
  private allocatedOutWidth = 0;
  private allocatedOutHeight = 0;
  private cachedStageWidth = 1920;
  private cachedStageHeight = 1080;
  private resizeObserver: ResizeObserver | null = null;
  private resizeRafId: number | null = null;
  private currentVideoRect: [number, number, number, number] = [0, 0, 1, 1];

  private lastRenderedMediaTime = -1;
  private lastVideoFrameWallTime = 0;
  private lastRvfcWallTime = 0;
  private resumeWarmupFrames = 0;
  private avgVideoFrameIntervalMs = 41.67;
  private frameSeedCounter = 0;

  private sourceFps = 24;
  private outputFps = 24;
  private decodedFrameCounter = 0;
  private outputFrameCounter = 0;
  private lastFpsWindowTime = performance.now();
  private lowFpsStrikeCount = 0;

  private onFrameSuccess?: () => void;
  private onFrameError?: () => void;
  private onFpsUpdate?: (fps: number, sourceFps?: number) => void;
  private onPerformanceDrop?: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    video: HTMLVideoElement,
    callbacks?: {
      onFrameSuccess?: () => void;
      onFrameError?: () => void;
      onFpsUpdate?: (fps: number, sourceFps?: number) => void;
      onPerformanceDrop?: () => void;
    }
  ) {
    this.canvas = canvas;
    (canvas as HTMLCanvasElement & { __rdxActiveRenderer?: VideoShaderRenderer }).__rdxActiveRenderer = this;
    this.video = video;
    this.onFrameSuccess = callbacks?.onFrameSuccess;
    this.onFrameError = callbacks?.onFrameError;
    this.onFpsUpdate = callbacks?.onFpsUpdate;
    this.onPerformanceDrop = callbacks?.onPerformanceDrop;

    this.cachedStageWidth = canvas.clientWidth || window.innerWidth || 1920;
    this.cachedStageHeight = canvas.clientHeight || window.innerHeight || 1080;
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        let dimsChanged = false;
        for (const entry of entries) {
          const w = entry.contentRect.width;
          const h = entry.contentRect.height;
          if (w > 0 && h > 0 && (w !== this.cachedStageWidth || h !== this.cachedStageHeight)) {
            this.cachedStageWidth = w;
            this.cachedStageHeight = h;
            dimsChanged = true;
          }
        }
        if (dimsChanged && this.isPipelineActive && !this.isDestroyed && this.resizeRafId === null) {
          this.resizeRafId = requestAnimationFrame(() => {
            this.resizeRafId = null;
            if (!this.isDestroyed && this.isPipelineActive) {
              this.renderFrame(true);
            }
          });
        }
      });
      this.resizeObserver.observe(canvas);
    }

    this.initWebGL();
    this.canvas.addEventListener("webglcontextlost", this.handleContextLost, false);
    this.canvas.addEventListener("webglcontextrestored", this.handleContextRestored, false);
    this.video.addEventListener("pause", this.onVideoPause);
  }

  private forgetGlResources() {
    this.quadBuffer = null;
    this.mainPass = null;
    this.downscalePass = null;
    this.flowPass = null;
    this.flowSmoothPass = null;
    this.ambiPass = null;
    this.currTexture = null;
    this.prevTexture = null;
    this.currLowTex = null;
    this.prevLowTex = null;
    this.currCoarseTex = null;
    this.prevCoarseTex = null;
    this.coarseFlowTex = null;
    this.flowTex = null;
    this.flowBwdTex = null;
    this.flowSmoothTex = null;
    this.ambiCurrTex = null;
    this.ambiPrevTex = null;
    this.lutTex = null;
    this.uploadedLutId = null;
    this.lutSize = 0;
    this.currLowFbo = null;
    this.prevLowFbo = null;
    this.currCoarseFbo = null;
    this.prevCoarseFbo = null;
    this.coarseFlowFbo = null;
    this.flowFbo = null;
    this.flowBwdFbo = null;
    this.flowSmoothFbo = null;
    this.ambiCurrFbo = null;
    this.ambiPrevFbo = null;
    this.flowResourcesAllocated = false;
    this.ambiResourcesAllocated = false;
    this.prevTextureAllocated = false;
    if (this.sceneCutCtx) {
      this.sceneCutCtx.canvas.width = 0;
      this.sceneCutCtx.canvas.height = 0;
      this.sceneCutCtx = null;
    }
    if (this.letterboxCtx) {
      this.letterboxCtx.canvas.width = 0;
      this.letterboxCtx.canvas.height = 0;
      this.letterboxCtx = null;
    }
    this.prevSceneLuma = null;
    this.allocatedSrcWidth = 0;
    this.allocatedSrcHeight = 0;
    this.allocatedOutWidth = 0;
    this.allocatedOutHeight = 0;
    this.hasPrevFrame = false;
    this.prevTextureAllocated = false;
    this.lastRenderedMediaTime = -1;
    this.newVideoFrameAvailable = true;
    this.gl = null;
  }

  private handleContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    this.stop();
    this.forgetGlResources();
  };

  private handleContextRestored = () => {
    if (this.isDestroyed) return;
    this.contextLost = false;
    this.forgetGlResources();
    this.initWebGL();
    if (!this.isPipelineActive) return;
    if (this.video.paused) {
      this.renderFrame(true);
    } else {
      this.start();
    }
  };

  private onVideoPause = () => {
    // Snap paused still-frames to phase=1.0 and sync prevTexture so resume never jumps backward
    this.clearPendingBitmap();
    this.hasPrevFrame = false;
    this.resumeWarmupFrames = 2;
    if (!this.isDestroyed && !this.contextLost && this.isPipelineActive && this.video.readyState >= 2) {
      this.lastBarScanTime = 0;
      this.newVideoFrameAvailable = true;
      this.renderFrame(true);
    }
  };

  private get effectiveBoostMode(): FrameBoostMode {
    if (this.frameBoostMode === "off") return "off";
    const rate = this.video.playbackRate || 1;
    if (rate > 1.25 || this.sourceFps >= 48) return "off";
    if (this.frameBoostMode === "flow" && this.runtimeDowngradedFlow) {
      return "smooth";
    }
    return this.frameBoostMode;
  }

  private get isPipelineActive(): boolean {
    return (
      this.mode !== "off" ||
      this.upscaleMode !== "off" ||
      this.frameBoostMode !== "off" ||
      this.ambilight ||
      this.autoCrop ||
      this.hdrToneMap ||
      this.smartVibrance ||
      this.filmGrain ||
      this.filmHalation ||
      this.lutPreset !== "off"
    );
  }

  private initWebGL() {
    const ctxAttribs: WebGLContextAttributes = {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    };

    const gl =
      this.canvas.getContext("webgl", ctxAttribs) ||
      (this.canvas.getContext("experimental-webgl", ctxAttribs) as WebGLRenderingContext | null) ||
      (this.canvas.getContext("webgl2", ctxAttribs) as WebGLRenderingContext | null);

    if (!gl) {
      console.warn("RDX VideoShaders: WebGL not supported");
      return;
    }

    if (gl.isContextLost()) {
      try {
        gl.getExtension("WEBGL_lose_context")?.restoreContext();
      } catch {}
    }

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.gl = gl;

    const quadBuffer = gl.createBuffer();
    if (!quadBuffer) return;
    this.quadBuffer = quadBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1, 0, 0,
         1, -1, 1, 0,
        -1,  1, 0, 1,
        -1,  1, 0, 1,
         1, -1, 1, 0,
         1,  1, 1, 1,
      ]),
      gl.STATIC_DRAW
    );

    this.mainPass = this.buildPass(FRAGMENT_MAIN_COMPOSITE);
    this.downscalePass = this.buildPass(FRAGMENT_DOWNSCALE);
    this.flowPass = this.buildPass(FRAGMENT_OPTICAL_FLOW);
    this.flowSmoothPass = this.buildPass(FRAGMENT_FLOW_SMOOTH);
    this.ambiPass = this.buildPass(FRAGMENT_AMBILIGHT);

    if (!this.mainPass) return;

    this.currTexture = this.createLinearTexture();
    this.prevTexture = this.createLinearTexture();

    const mp = this.mainPass.program;
    this.uCurrTexLoc = gl.getUniformLocation(mp, "u_currTex");
    this.uPrevTexLoc = gl.getUniformLocation(mp, "u_prevTex");
    this.uFlowTexLoc = gl.getUniformLocation(mp, "u_flowTex");
    this.uAmbiTexLoc = gl.getUniformLocation(mp, "u_ambiTex");
    this.uLutTexLoc = gl.getUniformLocation(mp, "u_lutTex");
    this.uTexelSizeLoc = gl.getUniformLocation(mp, "u_texelSize");
    this.uLowTexelSizeLoc = gl.getUniformLocation(mp, "u_lowTexelSize");
    this.uVideoRectLoc = gl.getUniformLocation(mp, "u_videoRect");
    this.uEnhanceModeLoc = gl.getUniformLocation(mp, "u_enhanceMode");
    this.uUpscaleModeLoc = gl.getUniformLocation(mp, "u_upscaleMode");
    this.uBoostModeLoc = gl.getUniformLocation(mp, "u_boostMode");
    this.uSplitCompareLoc = gl.getUniformLocation(mp, "u_splitCompare");
    this.uSplitPosLoc = gl.getUniformLocation(mp, "u_splitPos");
    this.uAmbilightLoc = gl.getUniformLocation(mp, "u_ambilight");
    this.uCropScaleLoc = gl.getUniformLocation(mp, "u_cropScale");
    this.uHdrToneMapLoc = gl.getUniformLocation(mp, "u_hdrToneMap");
    this.uSmartVibranceLoc = gl.getUniformLocation(mp, "u_smartVibrance");
    this.uFilmGrainLoc = gl.getUniformLocation(mp, "u_filmGrain");
    this.uFilmHalationLoc = gl.getUniformLocation(mp, "u_filmHalation");
    this.uPhaseLoc = gl.getUniformLocation(mp, "u_phase");
    this.uFrameSeedLoc = gl.getUniformLocation(mp, "u_frameSeed");
    this.uSharpnessLoc = gl.getUniformLocation(mp, "u_sharpness");
    this.uDebandThresholdLoc = gl.getUniformLocation(mp, "u_debandThreshold");
    this.uHardBarFracLoc = gl.getUniformLocation(mp, "u_hardBarFrac");
    this.uLutSizeLoc = gl.getUniformLocation(mp, "u_lutSize");
    this.uLutIntensityLoc = gl.getUniformLocation(mp, "u_lutIntensity");

    if (this.downscalePass) {
      this.uDownSrcLoc = gl.getUniformLocation(this.downscalePass.program, "u_src");
    }
    if (this.flowPass) {
      this.uFlowPrevLoc = gl.getUniformLocation(this.flowPass.program, "u_prevLow");
      this.uFlowCurrLoc = gl.getUniformLocation(this.flowPass.program, "u_currLow");
      this.uFlowCoarseLoc = gl.getUniformLocation(this.flowPass.program, "u_coarseFlow");
      this.uFlowLowTexelLoc = gl.getUniformLocation(this.flowPass.program, "u_lowTexel");
      this.uFlowUsePriorLoc = gl.getUniformLocation(this.flowPass.program, "u_usePrior");
      this.uFlowPriorSignLoc = gl.getUniformLocation(this.flowPass.program, "u_priorSign");
    }
    if (this.flowSmoothPass) {
      this.uFlowSmoothRawLoc = gl.getUniformLocation(this.flowSmoothPass.program, "u_rawFlow");
      this.uFlowSmoothBwdLoc = gl.getUniformLocation(this.flowSmoothPass.program, "u_bwdFlow");
      this.uFlowSmoothTexelLoc = gl.getUniformLocation(this.flowSmoothPass.program, "u_lowTexel");
    }
    if (this.ambiPass) {
      this.uAmbiSrcLoc = gl.getUniformLocation(this.ambiPass.program, "u_src");
      this.uAmbiPrevLoc = gl.getUniformLocation(this.ambiPass.program, "u_prevAmbi");
      this.uAmbiAlphaLoc = gl.getUniformLocation(this.ambiPass.program, "u_ambiAlpha");
      this.uAmbiHardBarLoc = gl.getUniformLocation(this.ambiPass.program, "u_hardBarFrac");
    }
  }

  private createLinearTexture(): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  private buildPass(fragSource: string): PassProgram | null {
    const gl = this.gl;
    if (!gl) return null;
    const vs = this.compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_QUAD);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fragSource);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }

    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error("RDX VideoShaders link error:", gl.getProgramInfoLog(program));
      gl.deleteProgram(program);
      return null;
    }

    return {
      program,
      aPosition: gl.getAttribLocation(program, "a_position"),
      aTexCoord: gl.getAttribLocation(program, "a_texCoord"),
      uFlipY: gl.getUniformLocation(program, "u_flipY"),
    };
  }

  private compileShader(type: number, source: string): WebGLShader | null {
    const gl = this.gl;
    if (!gl) return null;
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error("RDX VideoShaders compile error:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  private bindQuad(pass: PassProgram, flipY: boolean) {
    const gl = this.gl;
    if (!gl || !this.quadBuffer) return;
    gl.useProgram(pass.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(pass.aPosition);
    gl.vertexAttribPointer(pass.aPosition, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(pass.aTexCoord);
    gl.vertexAttribPointer(pass.aTexCoord, 2, gl.FLOAT, false, 16, 8);
    gl.uniform1f(pass.uFlipY, flipY ? 1.0 : 0.0);
  }

  private ensureFlowBuffers(): boolean {
    if (this.flowResourcesAllocated) return true;
    const gl = this.gl;
    if (!gl || !this.downscalePass || !this.flowPass) return false;

    const created: { tex: WebGLTexture; fbo: WebGLFramebuffer }[] = [];
    const makeTarget = (w: number, h: number) => {
      const tex = this.createLinearTexture();
      if (!tex) return null;
      const fbo = gl.createFramebuffer();
      if (!fbo) {
        gl.deleteTexture(tex);
        return null;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return null;
      }
      const target = { tex, fbo };
      created.push(target);
      return target;
    };

    const tCurr = makeTarget(FLOW_WIDTH, FLOW_HEIGHT);
    const tPrev = makeTarget(FLOW_WIDTH, FLOW_HEIGHT);
    const tCurrCoarse = makeTarget(COARSE_WIDTH, COARSE_HEIGHT);
    const tPrevCoarse = makeTarget(COARSE_WIDTH, COARSE_HEIGHT);
    const tCoarseFlow = makeTarget(COARSE_WIDTH, COARSE_HEIGHT);
    const tFlow = makeTarget(FLOW_WIDTH, FLOW_HEIGHT);
    const tFlowBwd = makeTarget(FLOW_WIDTH, FLOW_HEIGHT);
    const tFlowSmooth = makeTarget(FLOW_WIDTH, FLOW_HEIGHT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!tCurr || !tPrev || !tCurrCoarse || !tPrevCoarse || !tCoarseFlow || !tFlow || !tFlowBwd || !tFlowSmooth) {
      for (const target of created) {
        gl.deleteTexture(target.tex);
        gl.deleteFramebuffer(target.fbo);
      }
      return false;
    }

    this.currLowTex = tCurr.tex;
    this.currLowFbo = tCurr.fbo;
    this.prevLowTex = tPrev.tex;
    this.prevLowFbo = tPrev.fbo;
    this.currCoarseTex = tCurrCoarse.tex;
    this.currCoarseFbo = tCurrCoarse.fbo;
    this.prevCoarseTex = tPrevCoarse.tex;
    this.prevCoarseFbo = tPrevCoarse.fbo;
    this.coarseFlowTex = tCoarseFlow.tex;
    this.coarseFlowFbo = tCoarseFlow.fbo;
    this.flowTex = tFlow.tex;
    this.flowFbo = tFlow.fbo;
    this.flowBwdTex = tFlowBwd.tex;
    this.flowBwdFbo = tFlowBwd.fbo;
    this.flowSmoothTex = tFlowSmooth.tex;
    this.flowSmoothFbo = tFlowSmooth.fbo;
    this.flowResourcesAllocated = true;
    return true;
  }

  private ensureAmbilightBuffers(): boolean {
    if (this.ambiResourcesAllocated) return true;
    const gl = this.gl;
    if (!gl || !this.ambiPass) return false;

    const created: { tex: WebGLTexture; fbo: WebGLFramebuffer }[] = [];
    const makeAmbiTarget = () => {
      const tex = this.createLinearTexture();
      if (!tex) return null;
      const fbo = gl.createFramebuffer();
      if (!fbo) {
        gl.deleteTexture(tex);
        return null;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, AMBI_WIDTH, AMBI_HEIGHT, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        return null;
      }
      const target = { tex, fbo };
      created.push(target);
      return target;
    };

    const aCurr = makeAmbiTarget();
    const aPrev = makeAmbiTarget();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!aCurr || !aPrev) {
      for (const target of created) {
        gl.deleteTexture(target.tex);
        gl.deleteFramebuffer(target.fbo);
      }
      return false;
    }

    this.ambiCurrTex = aCurr.tex;
    this.ambiCurrFbo = aCurr.fbo;
    this.ambiPrevTex = aPrev.tex;
    this.ambiPrevFbo = aPrev.fbo;
    this.ambiResourcesAllocated = true;
    this.ambiPrimed = false;
    return true;
  }

  public setConfig(config: ShaderPipelineConfig) {
    const nextSplit = Boolean(config.splitCompare);
    const nextSplitPos =
      typeof config.splitComparePos === "number" && Number.isFinite(config.splitComparePos)
        ? Math.min(0.96, Math.max(0.04, config.splitComparePos))
        : this.splitComparePos;
    const nextAmbi = Boolean(config.ambilight);
    const nextAutoCrop = Boolean(config.autoCrop);
    const nextHdr = Boolean(config.hdrToneMap);
    const nextVibrance = Boolean(config.smartVibrance);
    const nextFilmGrain = Boolean(config.filmGrain);
    const nextFilmHalation = Boolean(config.filmHalation);
    const nextLutPreset = config.lutPreset || "off";
    const nextLutIntensity =
      typeof config.lutIntensity === "number" && Number.isFinite(config.lutIntensity)
        ? Math.min(1, Math.max(0, config.lutIntensity))
        : 0.65;
    const nextAspect = config.aspectMode || "auto";

    const boostExplicitlyChanged = this.frameBoostMode !== config.frameBoost;
    const changed =
      this.mode !== config.enhance ||
      this.upscaleMode !== config.upscale ||
      boostExplicitlyChanged ||
      this.splitCompare !== nextSplit ||
      Math.abs(this.splitComparePos - nextSplitPos) > 0.0005 ||
      this.ambilight !== nextAmbi ||
      this.autoCrop !== nextAutoCrop ||
      this.hdrToneMap !== nextHdr ||
      this.smartVibrance !== nextVibrance ||
      this.filmGrain !== nextFilmGrain ||
      this.filmHalation !== nextFilmHalation ||
      this.lutPreset !== nextLutPreset ||
      Math.abs(this.lutIntensity - nextLutIntensity) > 0.001 ||
      this.aspectMode !== nextAspect;

    this.mode = config.enhance;
    this.upscaleMode = config.upscale;
    this.frameBoostMode = config.frameBoost;
    if (boostExplicitlyChanged) {
      this.runtimeDowngradedFlow = false;
      this.hasPrevFrame = false;
    }
    this.splitCompare = nextSplit;
    this.splitComparePos = nextSplitPos;
    this.ambilight = nextAmbi;
    this.autoCrop = nextAutoCrop;
    this.hdrToneMap = nextHdr;
    this.smartVibrance = nextVibrance;
    this.filmGrain = nextFilmGrain;
    this.filmHalation = nextFilmHalation;
    this.lutPreset = nextLutPreset;
    this.lutIntensity = nextLutIntensity;
    this.aspectMode = nextAspect;
    this.syncLutTexture();

    if (!changed) return;

    this.hasReportedSuccess = false;
    this.lowFpsStrikeCount = 0;
    this.newVideoFrameAvailable = true;

    if (!this.isPipelineActive) {
      this.stop();
    } else {
      this.start();
      this.renderFrame(true);
    }
  }

  private syncLutTexture() {
    const gl = this.gl;
    if (!gl) return;
    if (this.lutPreset === "off") {
      this.lutSize = 0;
      this.uploadedLutId = null;
      return;
    }
    if (this.uploadedLutId === this.lutPreset && this.lutTex) return;

    const lut = resolveLutData(this.lutPreset);
    if (!lut) {
      this.lutSize = 0;
      this.uploadedLutId = null;
      return;
    }

    if (!this.lutTex) {
      this.lutTex = this.createLinearTexture();
    }
    if (!this.lutTex) return;

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      lut.size * lut.size,
      lut.size,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      lut.data
    );
    this.lutSize = lut.size;
    this.uploadedLutId = lut.id;
  }

  public setSplitComparePos(pos: number) {
    const clamped = Math.min(0.96, Math.max(0.04, pos));
    if (Math.abs(this.splitComparePos - clamped) <= 0.0003) return;
    this.splitComparePos = clamped;
    if (this.splitCompare && this.isPipelineActive) {
      this.renderFrame(true);
    }
  }

  public setMode(mode: VideoEnhanceMode) {
    this.setConfig({
      enhance: mode,
      upscale: this.upscaleMode,
      frameBoost: this.frameBoostMode,
      splitCompare: this.splitCompare,
      splitComparePos: this.splitComparePos,
      ambilight: this.ambilight,
      autoCrop: this.autoCrop,
      hdrToneMap: this.hdrToneMap,
      smartVibrance: this.smartVibrance,
      filmGrain: this.filmGrain,
      filmHalation: this.filmHalation,
      lutPreset: this.lutPreset,
      lutIntensity: this.lutIntensity,
      aspectMode: this.aspectMode,
    });
  }

  public setSharpness(val: number) {
    this.sharpness = Math.max(0.0, Math.min(1.0, val));
    if (this.isPipelineActive) this.renderFrame(true);
  }

  public setDebandThreshold(val: number) {
    this.debandThreshold = Math.max(0.005, Math.min(0.1, val));
    if (this.isPipelineActive) this.renderFrame(true);
  }

  private clearPendingBitmap() {
    this.bitmapEpoch++;
    this.bitmapInFlight = false;
    if (this.readyBitmap) {
      try {
        this.readyBitmap.close();
      } catch {}
      this.readyBitmap = null;
    }
    this.readyBitmapMediaTime = -1;
  }

  private scheduleAsyncVideoCapture() {
    if (
      this.isDestroyed ||
      !this.isRunning ||
      this.bitmapInFlight ||
      typeof createImageBitmap !== "function" ||
      this.video.readyState < 2 ||
      this.video.seeking ||
      this.video.videoWidth <= 0
    ) {
      return;
    }
    const epoch = this.bitmapEpoch;
    const captureMediaTime = this.video.currentTime;
    this.bitmapInFlight = true;

    createImageBitmap(this.video)
      .then((bmp) => {
        if (this.isDestroyed || !this.isRunning || epoch !== this.bitmapEpoch) {
          try {
            bmp.close();
          } catch {}
          return;
        }
        this.bitmapInFlight = false;
        if (this.readyBitmap) {
          try {
            this.readyBitmap.close();
          } catch {}
        }
        this.readyBitmap = bmp;
        this.readyBitmapMediaTime = captureMediaTime;
        this.newVideoFrameAvailable = true;
        if (!document.hidden && this.isPipelineActive && this.animFrameId === null) {
          this.animFrameId = requestAnimationFrame(this.renderLoop);
        }
      })
      .catch(() => {
        if (epoch === this.bitmapEpoch) {
          this.bitmapInFlight = false;
        }
      });
  }

  private setupRvfc(forceReset = false) {
    if (forceReset) this.teardownRvfc();
    if (this.rvfcId !== null) return;
    const vid = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
    };
    if (typeof vid.requestVideoFrameCallback === "function") {
      const onFrame = (now: number) => {
        if (this.isDestroyed || !this.isRunning) {
          this.rvfcId = null;
          return;
        }
        if (this.lastRvfcWallTime > 0) {
          const delta = now - this.lastRvfcWallTime;
          if (delta >= 14 && delta <= 80) {
            this.avgVideoFrameIntervalMs = this.avgVideoFrameIntervalMs * 0.82 + delta * 0.18;
          }
        }
        this.lastRvfcWallTime = now;
        this.decodedFrameCounter++;

        // Offload slow WebKitGTK YUV/SAR->RGBA conversion (especially 1281x534 odd SAR!) off main thread
        if (typeof createImageBitmap === "function" && !this.video.paused) {
          this.scheduleAsyncVideoCapture();
        } else {
          this.lastVideoFrameWallTime = now;
          this.newVideoFrameAvailable = true;
        }

        if (!document.hidden && this.isPipelineActive && this.animFrameId === null) {
          this.animFrameId = requestAnimationFrame(this.renderLoop);
        }
        this.rvfcId = vid.requestVideoFrameCallback!(onFrame);
      };
      this.rvfcId = vid.requestVideoFrameCallback(onFrame);
    }
  }

  private teardownRvfc() {
    if (this.rvfcId !== null) {
      const vid = this.video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      };
      if (typeof vid.cancelVideoFrameCallback === "function") {
        try {
          vid.cancelVideoFrameCallback(this.rvfcId);
        } catch {}
      }
      this.rvfcId = null;
    }
  }

  private handleVideoPlay = () => {
    if (this.isRunning && !this.isDestroyed && this.isPipelineActive && !document.hidden) {
      this.clearPendingBitmap();
      this.hasPrevFrame = false;
      this.resumeWarmupFrames = 2;
      this.decodedFrameCounter = 0;
      this.outputFrameCounter = 0;
      this.lowFpsStrikeCount = 0;
      const now = performance.now();
      this.lastFpsWindowTime = now;
      this.lastVideoFrameWallTime = now;
      this.newVideoFrameAvailable = this.lastRenderedMediaTime === -1;
      this.setupRvfc(true);
      if (this.animFrameId === null) {
        this.animFrameId = requestAnimationFrame(this.renderLoop);
      }
    }
  };

  private handleVideoLoadedData = () => {
    if (this.isRunning && !this.isDestroyed && this.isPipelineActive) {
      this.hasPrevFrame = false;
      this.resumeWarmupFrames = 2;
    this.lastBarScanTime = 0;
      this.ambiPrimed = false;
      this.lastRenderedMediaTime = -1;
      this.newVideoFrameAvailable = true;
      this.setupRvfc(true);
      this.renderFrame(true);
      if (!this.video.paused && !document.hidden && this.animFrameId === null) {
        this.animFrameId = requestAnimationFrame(this.renderLoop);
      }
    }
  };

  private handleVideoSeeked = () => {
    if (this.isRunning && !this.isDestroyed && this.isPipelineActive) {
      this.clearPendingBitmap();
      this.hasPrevFrame = false;
      this.resumeWarmupFrames = 2;
    this.lastBarScanTime = 0;
      this.ambiPrimed = false;
      this.lowFpsStrikeCount = 0;
      this.newVideoFrameAvailable = true;
      this.setupRvfc(true);
      this.renderFrame(true);
    }
  };

  private handleVisibilityChange = () => {
    if (
      !document.hidden &&
      this.isRunning &&
      !this.isDestroyed &&
      this.isPipelineActive &&
      !this.video.paused &&
      !this.video.ended
    ) {
      this.decodedFrameCounter = 0;
      this.outputFrameCounter = 0;
      this.lowFpsStrikeCount = 0;
      this.lastFpsWindowTime = performance.now();
      this.setupRvfc(true);
      if (this.animFrameId === null) {
        this.animFrameId = requestAnimationFrame(this.renderLoop);
      }
    }
  };

  private attachListeners() {
    if (this.listenersAttached) return;
    this.video.addEventListener("play", this.handleVideoPlay);
    this.video.addEventListener("playing", this.handleVideoPlay);
    this.video.addEventListener("loadeddata", this.handleVideoLoadedData);
    this.video.addEventListener("seeked", this.handleVideoSeeked);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    this.listenersAttached = true;
  }

  private detachListeners() {
    if (!this.listenersAttached) return;
    this.video.removeEventListener("play", this.handleVideoPlay);
    this.video.removeEventListener("playing", this.handleVideoPlay);
    this.video.removeEventListener("loadeddata", this.handleVideoLoadedData);
    this.video.removeEventListener("seeked", this.handleVideoSeeked);
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.listenersAttached = false;
  }

  public start() {
    if (!this.isPipelineActive || this.isDestroyed || this.contextLost) return;
    if (this.isRunning && (this.animFrameId !== null || this.rvfcId !== null)) {
      if (this.effectiveBoostMode !== "off" && this.animFrameId === null && !document.hidden) {
        this.animFrameId = requestAnimationFrame(this.renderLoop);
      }
      return;
    }
    this.isRunning = true;
    this.hasReportedSuccess = false;
    this.hasPrevFrame = false;
    this.resumeWarmupFrames = 2;
    this.lastBarScanTime = 0;
    this.ambiPrimed = false;
    this.newVideoFrameAvailable = true;
    this.decodedFrameCounter = 0;
    this.outputFrameCounter = 0;
    this.lowFpsStrikeCount = 0;
    this.lastFpsWindowTime = performance.now();
    this.attachListeners();
    this.setupRvfc(true);
    if (this.animFrameId === null && !document.hidden) {
      this.animFrameId = requestAnimationFrame(this.renderLoop);
    }
  }

  public stop() {
    this.isRunning = false;
    this.clearPendingBitmap();
    this.detachListeners();
    this.teardownRvfc();
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  private renderLoop = (now: number) => {
    this.animFrameId = null;
    if (
      !this.isRunning ||
      this.isDestroyed ||
      this.contextLost ||
      !this.isPipelineActive ||
      document.hidden ||
      this.video.paused ||
      this.video.ended
    ) {
      return;
    }

    const boostActive = this.effectiveBoostMode !== "off";

    this.renderFrame(false, now);

    if (boostActive || this.rvfcId === null) {
      this.animFrameId = requestAnimationFrame(this.renderLoop);
    }
  };

  private computeStageAndVideoRect(
    srcW: number,
    srcH: number
  ): { outW: number; outH: number; rect: [number, number, number, number] } {
    const useLinuxBoostBudget = IS_LINUX_SHM && this.effectiveBoostMode !== "off";
    const maxW = useLinuxBoostBudget ? LINUX_BOOST_MAX_WIDTH : MAX_UPSCALE_WIDTH;
    const maxH = useLinuxBoostBudget ? LINUX_BOOST_MAX_HEIGHT : MAX_UPSCALE_HEIGHT;

    if (!this.ambilight) {
      if (this.upscaleMode === "off") {
        if (useLinuxBoostBudget && (srcW > maxW || srcH > maxH)) {
          const down = Math.min(maxW / srcW, maxH / srcH);
          return {
            outW: Math.round((srcW * down) / 2) * 2,
            outH: Math.round((srcH * down) / 2) * 2,
            rect: [0, 0, 1, 1],
          };
        }
        return {
          outW: Math.round(srcW / 2) * 2,
          outH: Math.round(srcH / 2) * 2,
          rect: [0, 0, 1, 1],
        };
      }
      if (srcH >= maxH || srcW >= maxW) {
        const fit = Math.min(maxW / srcW, maxH / srcH, 1.0);
        return {
          outW: Math.round((srcW * fit) / 2) * 2,
          outH: Math.round((srcH * fit) / 2) * 2,
          rect: [0, 0, 1, 1],
        };
      }
      const scale = Math.min(maxW / srcW, maxH / srcH, 1.5);
      if (scale <= 1.04) {
        return {
          outW: Math.round(srcW / 2) * 2,
          outH: Math.round(srcH / 2) * 2,
          rect: [0, 0, 1, 1],
        };
      }
      return {
        outW: Math.round((srcW * scale) / 2) * 2,
        outH: Math.round((srcH * scale) / 2) * 2,
        rect: [0, 0, 1, 1],
      };
    }

    const stageClientW = this.cachedStageWidth || 1920;
    const stageClientH = this.cachedStageHeight || 1080;
    const stageAspect = stageClientW / Math.max(1, stageClientH);

    let vidAspect = srcW / Math.max(1, srcH);
    if (this.aspectMode === "16:9") vidAspect = 16 / 9;
    else if (this.aspectMode === "21:9") vidAspect = 21 / 9;
    else if (this.aspectMode === "4:3") vidAspect = 4 / 3;

    let rect: [number, number, number, number] = [0, 0, 1, 1];
    if (Math.abs(vidAspect - stageAspect) > 0.015) {
      if (vidAspect > stageAspect) {
        const hFrac = stageAspect / vidAspect;
        const padY = (1.0 - hFrac) * 0.5;
        rect = [0.0, padY, 1.0, 1.0 - padY];
      } else {
        const wFrac = vidAspect / stageAspect;
        const padX = (1.0 - wFrac) * 0.5;
        rect = [padX, 0.0, 1.0 - padX, 1.0];
      }
    }

    const baseTargetW = this.upscaleMode !== "off" ? maxW : Math.min(maxW, Math.max(1280, srcW));
    const clampedW = Math.min(maxW, Math.max(960, baseTargetW));
    let outW = Math.round(clampedW / 2) * 2;
    let outH = Math.round((outW / stageAspect) / 2) * 2;
    if (outH > maxH) {
      outH = maxH;
      outW = Math.round((outH * stageAspect) / 2) * 2;
    }

    return { outW, outH, rect };
  }

  private ensureTextureAllocation(srcW: number, srcH: number): boolean {
    const gl = this.gl;
    if (!gl || !this.currTexture || !this.prevTexture) return false;

    const { outW, outH, rect } = this.computeStageAndVideoRect(srcW, srcH);
    this.currentVideoRect = rect;

    const wantsPrevTexture = this.effectiveBoostMode !== "off";
    if (this.allocatedSrcWidth !== srcW || this.allocatedSrcHeight !== srcH) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.currTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, srcW, srcH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      if (wantsPrevTexture) {
        gl.bindTexture(gl.TEXTURE_2D, this.prevTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, srcW, srcH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        this.prevTextureAllocated = true;
      } else {
        this.prevTextureAllocated = false;
      }

      this.allocatedSrcWidth = srcW;
      this.allocatedSrcHeight = srcH;
      this.hasPrevFrame = false;
      this.detectedBarFrac = 0;
      this.pendingBarFrac = 0;
      this.barConfirmCount = 0;
      this.lastBarScanTime = 0;
    } else if (wantsPrevTexture && !this.prevTextureAllocated) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.prevTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, srcW, srcH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.prevTextureAllocated = true;
      this.hasPrevFrame = false;
    }

    if (this.allocatedOutWidth !== outW || this.allocatedOutHeight !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
      this.allocatedOutWidth = outW;
      this.allocatedOutHeight = outH;
    }

    return true;
  }

  private updateOpticalFlowPyramid() {
    const gl = this.gl;
    if (
      !gl ||
      !this.downscalePass ||
      !this.flowPass ||
      !this.currTexture ||
      !this.ensureFlowBuffers() ||
      !this.currLowTex ||
      !this.currLowFbo ||
      !this.prevLowTex ||
      !this.prevLowFbo ||
      !this.currCoarseTex ||
      !this.currCoarseFbo ||
      !this.prevCoarseTex ||
      !this.prevCoarseFbo ||
      !this.coarseFlowTex ||
      !this.coarseFlowFbo ||
      !this.flowTex ||
      !this.flowFbo ||
      !this.flowBwdTex ||
      !this.flowBwdFbo
    ) {
      return;
    }

    // Swap fine (240x135) & coarse (60x34) pyramid ping-pong buffers
    const tmpTex = this.prevLowTex;
    const tmpFbo = this.prevLowFbo;
    this.prevLowTex = this.currLowTex;
    this.prevLowFbo = this.currLowFbo;
    this.currLowTex = tmpTex;
    this.currLowFbo = tmpFbo;

    const tmpCTex = this.prevCoarseTex;
    const tmpCFbo = this.prevCoarseFbo;
    this.prevCoarseTex = this.currCoarseTex;
    this.prevCoarseFbo = this.currCoarseFbo;
    this.currCoarseTex = tmpCTex;
    this.currCoarseFbo = tmpCFbo;

    // 1. Downscale full frame -> 240x135 fine -> 60x34 coarse
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.currLowFbo);
    gl.viewport(0, 0, FLOW_WIDTH, FLOW_HEIGHT);
    this.bindQuad(this.downscalePass, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currTexture);
    gl.uniform1i(this.uDownSrcLoc, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.currCoarseFbo);
    gl.viewport(0, 0, COARSE_WIDTH, COARSE_HEIGHT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currLowTex);
    gl.uniform1i(this.uDownSrcLoc, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (!this.hasPrevFrame) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return;
    }

    // 2. Coarse Optical Flow (60x34) -> regional/camera motion prior
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.coarseFlowFbo);
    gl.viewport(0, 0, COARSE_WIDTH, COARSE_HEIGHT);
    this.bindQuad(this.flowPass, false);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.prevCoarseTex);
    gl.uniform1i(this.uFlowPrevLoc, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.currCoarseTex);
    gl.uniform1i(this.uFlowCurrLoc, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.prevCoarseTex);
    gl.uniform1i(this.uFlowCoarseLoc, 2);
    gl.uniform2f(this.uFlowLowTexelLoc, 1.0 / COARSE_WIDTH, 1.0 / COARSE_HEIGHT);
    gl.uniform1f(this.uFlowUsePriorLoc, 0.0);
    gl.uniform1f(this.uFlowPriorSignLoc, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 3a. Fine Forward Optical Flow (240x135, prev -> curr) guided by coarse prior
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.flowFbo);
    gl.viewport(0, 0, FLOW_WIDTH, FLOW_HEIGHT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.prevLowTex);
    gl.uniform1i(this.uFlowPrevLoc, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.currLowTex);
    gl.uniform1i(this.uFlowCurrLoc, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.coarseFlowTex);
    gl.uniform1i(this.uFlowCoarseLoc, 2);
    gl.uniform2f(this.uFlowLowTexelLoc, 1.0 / FLOW_WIDTH, 1.0 / FLOW_HEIGHT);
    gl.uniform1f(this.uFlowUsePriorLoc, 1.0);
    gl.uniform1f(this.uFlowPriorSignLoc, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 3b. Fine Backward Optical Flow (240x135, curr -> prev) for occlusion consistency
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.flowBwdFbo);
    gl.viewport(0, 0, FLOW_WIDTH, FLOW_HEIGHT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currLowTex);
    gl.uniform1i(this.uFlowPrevLoc, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.prevLowTex);
    gl.uniform1i(this.uFlowCurrLoc, 1);
    gl.uniform1f(this.uFlowPriorSignLoc, -1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 4. 3x3 Bilateral Consensus + Forward-Backward Occlusion Guard + Shear Guard
    if (this.flowSmoothPass && this.flowSmoothFbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.flowSmoothFbo);
      gl.viewport(0, 0, FLOW_WIDTH, FLOW_HEIGHT);
      this.bindQuad(this.flowSmoothPass, false);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.flowTex);
      gl.uniform1i(this.uFlowSmoothRawLoc, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.flowBwdTex);
      gl.uniform1i(this.uFlowSmoothBwdLoc, 1);
      gl.uniform2f(this.uFlowSmoothTexelLoc, 1.0 / FLOW_WIDTH, 1.0 / FLOW_HEIGHT);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private updateGpuAmbilight() {
    const gl = this.gl;
    if (
      !gl ||
      !this.ambiPass ||
      !this.currTexture ||
      !this.ensureAmbilightBuffers() ||
      !this.ambiCurrTex ||
      !this.ambiCurrFbo ||
      !this.ambiPrevTex ||
      !this.ambiPrevFbo
    ) {
      return;
    }

    const tmpTex = this.ambiPrevTex;
    const tmpFbo = this.ambiPrevFbo;
    this.ambiPrevTex = this.ambiCurrTex;
    this.ambiPrevFbo = this.ambiCurrFbo;
    this.ambiCurrTex = tmpTex;
    this.ambiCurrFbo = tmpFbo;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ambiCurrFbo);
    gl.viewport(0, 0, AMBI_WIDTH, AMBI_HEIGHT);
    this.bindQuad(this.ambiPass, false);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currTexture);
    gl.uniform1i(this.uAmbiSrcLoc, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.ambiPrimed ? this.ambiPrevTex : this.currTexture);
    gl.uniform1i(this.uAmbiPrevLoc, 1);

    gl.uniform1f(
      this.uAmbiAlphaLoc,
      !this.ambiPrimed ? 1.0 : this.isSceneCutFrame ? 0.68 : 0.18
    );
    gl.uniform1f(this.uAmbiHardBarLoc, this.detectedBarFrac);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    this.ambiPrimed = true;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  public renderFrame(force = false, wallNow = performance.now()) {
    const gl = this.gl;
    if (!gl || this.contextLost || gl.isContextLost() || !this.mainPass || !this.currTexture || !this.prevTexture) return;
    if (this.video.seeking || this.video.readyState < 2) return;

    const srcW = this.video.videoWidth || 1920;
    const srcH = this.video.videoHeight || 1080;
    if (srcW <= 0 || srcH <= 0) return;

    const prevOutW = this.allocatedOutWidth;
    const prevOutH = this.allocatedOutHeight;
    if (!this.ensureTextureAllocation(srcW, srcH)) return;
    const resized = prevOutW !== this.allocatedOutWidth || prevOutH !== this.allocatedOutHeight;

    const curMediaTime = this.video.currentTime;
    const hasAsyncBitmap = this.readyBitmap !== null;
    let shouldUploadNewVideoFrame =
      force || resized || this.lastRenderedMediaTime === -1 || hasAsyncBitmap;

    if (!shouldUploadNewVideoFrame) {
      const minFrameDelta = 0.033 * Math.max(0.5, this.video.playbackRate || 1);
      const mediaAdvanced = Math.abs(curMediaTime - this.lastRenderedMediaTime) >= minFrameDelta;
      const sinceLastFrame = wallNow - this.lastVideoFrameWallTime;

      if (this.rvfcId !== null && sinceLastFrame < 95) {
        shouldUploadNewVideoFrame = this.newVideoFrameAvailable;
      } else if (mediaAdvanced) {
        if (typeof createImageBitmap === "function" && !this.video.paused) {
          this.scheduleAsyncVideoCapture();
        } else {
          shouldUploadNewVideoFrame = true;
        }
        if (this.lastVideoFrameWallTime > 0 && sinceLastFrame >= 14 && sinceLastFrame <= 80) {
          this.avgVideoFrameIntervalMs =
            this.avgVideoFrameIntervalMs * 0.82 + sinceLastFrame * 0.18;
        }
        this.lastVideoFrameWallTime = wallNow;
        this.decodedFrameCounter++;
        if (this.rvfcId !== null && sinceLastFrame > 250) {
          this.setupRvfc(true);
        }
      }
    }

    const activeBoost = this.effectiveBoostMode;

    if (!shouldUploadNewVideoFrame && activeBoost === "off") {
      return;
    }

    if (shouldUploadNewVideoFrame) {
      const bmpToUpload = this.readyBitmap;
      const uploadMediaTime = bmpToUpload ? this.readyBitmapMediaTime : curMediaTime;
      this.readyBitmap = null;
      this.readyBitmapMediaTime = -1;

      const mediaJump =
        this.lastRenderedMediaTime !== -1 &&
        Math.abs(uploadMediaTime - this.lastRenderedMediaTime) > 0.25;
      if (mediaJump) {
        this.hasPrevFrame = false;
        this.isSceneCutFrame = true;
        this.resumeWarmupFrames = 2;
      } else if (activeBoost !== "off" && this.lastRenderedMediaTime !== -1 && !force && !resized) {
        const tmp = this.prevTexture;
        this.prevTexture = this.currTexture;
        this.currTexture = tmp;
        this.hasPrevFrame = true;
        if (this.resumeWarmupFrames > 0) {
          this.resumeWarmupFrames--;
        }
      }

      const uploadSource: TexImageSource = bmpToUpload || this.video;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.currTexture);
      try {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);
        this.lastRenderedMediaTime = uploadMediaTime;
        if ((!force && !resized) || this.lastVideoFrameWallTime === 0) {
          this.lastVideoFrameWallTime = wallNow;
        }
        this.newVideoFrameAvailable = false;
      } catch (err) {
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);
          this.lastRenderedMediaTime = uploadMediaTime;
          if ((!force && !resized) || this.lastVideoFrameWallTime === 0) {
            this.lastVideoFrameWallTime = wallNow;
          }
          this.newVideoFrameAvailable = false;
        } catch (err2) {
          if (bmpToUpload) {
            try {
              bmpToUpload.close();
            } catch {}
          }
          console.warn("RDX VideoShaders frame upload blocked:", err, err2);
          if (this.onFrameError) this.onFrameError();
          return;
        }
      }

      if (activeBoost !== "off" && !this.hasPrevFrame) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.prevTexture);
        try {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);
        } catch {
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSource);
          } catch {}
        }
      }

      // Zero-stall 16x9 scene-cut detector (throttled when only Ambilight is active)
      this.isSceneCutFrame = false;
      const shouldScanScene =
        activeBoost !== "off" || (this.ambilight && wallNow - this.lastSceneScanTime >= 180);
      if (shouldScanScene) {
        this.lastSceneScanTime = wallNow;
        try {
          if (!this.sceneCutCtx && typeof document !== "undefined") {
            const sc = document.createElement("canvas");
            sc.width = 16;
            sc.height = 9;
            this.sceneCutCtx = sc.getContext("2d", { willReadFrequently: true });
          }
          if (this.sceneCutCtx) {
            this.sceneCutCtx.drawImage(uploadSource, 0, 0, 16, 9);
            const px = this.sceneCutCtx.getImageData(0, 0, 16, 9).data;
            const curLuma = this.sceneCutLumaBuf;
            let sumDiff = 0;
            const prevLuma = this.prevSceneLuma;
            for (let i = 0; i < 144; i++) {
              const o = i * 4;
              const l = (px[o] * 54 + px[o + 1] * 183 + px[o + 2] * 19) >> 8;
              if (prevLuma) {
                sumDiff += Math.abs(l - prevLuma[i]);
              }
              curLuma[i] = l;
            }
            if (prevLuma && sumDiff / (144 * 255) > 0.21) {
              this.isSceneCutFrame = true;
            }
            if (!this.prevSceneLuma) {
              this.prevSceneLuma = new Uint8Array(144);
            }
            this.prevSceneLuma.set(curLuma);
          }
        } catch {}
      }

      // Periodic hardcoded letterbox bar detector (16x64 every 1.2s, Ambilight & Auto-Crop):
      // Requires BOTH strict pure-black bars (maxLuma <= 5) AND a sharp simultaneous horizontal
      // content step at the top & bottom bar boundaries so dark space/night scenes never false-trigger.
      if ((this.ambilight || this.autoCrop) && wallNow - this.lastBarScanTime >= 1200) {
        this.lastBarScanTime = wallNow;
        try {
          if (!this.letterboxCtx && typeof document !== "undefined") {
            const lc = document.createElement("canvas");
            lc.width = 16;
            lc.height = 64;
            this.letterboxCtx = lc.getContext("2d", { willReadFrequently: true });
          }
          if (this.letterboxCtx) {
            this.letterboxCtx.drawImage(uploadSource, 0, 0, 16, 64);
            const data = this.letterboxCtx.getImageData(0, 0, 16, 64).data;
            const rowMax = this.letterboxRowMaxBuf;
            for (let y = 0; y < 64; y++) {
              let m = 0;
              for (let x = 2; x < 14; x++) {
                const o = (y * 16 + x) * 4;
                const l = (data[o] * 54 + data[o + 1] * 183 + data[o + 2] * 19) >> 8;
                if (l > m) m = l;
              }
              rowMax[y] = m;
            }
            let midMax = 0;
            for (let y = 24; y < 40; y++) {
              if (rowMax[y] > midMax) midMax = rowMax[y];
            }
            if (midMax > 42) {
              let barRows = 0;
              for (let y = 0; y < 11; y++) {
                if (rowMax[y] <= 5 && rowMax[63 - y] <= 5) {
                  barRows++;
                } else {
                  break;
                }
              }
              // Verify a real sharp letterbox edge immediately inside BOTH top and bottom bars
              const hasSharpEdge =
                barRows >= 2 &&
                barRows < 11 &&
                rowMax[barRows] >= 22 &&
                rowMax[63 - barRows] >= 22;

              const measuredFrac = barRows >= 2 ? Math.min(0.16, barRows / 64.0) : 0;
              if (measuredFrac < this.detectedBarFrac - 0.015) {
                // Instant retreat whenever real pixels appear inside previously detected bar zone
                this.detectedBarFrac = measuredFrac;
                this.pendingBarFrac = measuredFrac;
                this.barConfirmCount = 0;
              } else if (hasSharpEdge) {
                if (Math.abs(measuredFrac - this.pendingBarFrac) <= 0.016) {
                  this.barConfirmCount++;
                  if (this.barConfirmCount >= 3) {
                    this.detectedBarFrac = measuredFrac;
                  }
                } else {
                  this.pendingBarFrac = measuredFrac;
                  this.barConfirmCount = 1;
                }
              } else if (measuredFrac === 0) {
                this.barConfirmCount = 0;
              }
            }
          }
        } catch {}
      }

      if (bmpToUpload) {
        try {
          bmpToUpload.close();
        } catch {}
      }

      if (activeBoost === "flow" && !this.isSceneCutFrame) {
        this.updateOpticalFlowPyramid();
      }
      if (this.ambilight) {
        this.updateGpuAmbilight();
      }
    }

    let phase = 1.0;
    if (
      activeBoost !== "off" &&
      this.hasPrevFrame &&
      this.resumeWarmupFrames === 0 &&
      !this.isSceneCutFrame &&
      !this.video.paused
    ) {
      const elapsedSinceArrival = Math.max(0, wallNow - this.lastVideoFrameWallTime);
      const interval = Math.max(
        24,
        this.avgVideoFrameIntervalMs / Math.max(0.5, this.video.playbackRate || 1)
      );
      phase = Math.min(1.0, elapsedSinceArrival / interval);
    }

    this.frameSeedCounter = (this.frameSeedCounter + 1) % 64;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.allocatedOutWidth, this.allocatedOutHeight);
    this.bindQuad(this.mainPass, true);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currTexture);
    gl.uniform1i(this.uCurrTexLoc, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(
      gl.TEXTURE_2D,
      activeBoost !== "off" && this.prevTextureAllocated ? this.prevTexture : this.currTexture
    );
    gl.uniform1i(this.uPrevTexLoc, 1);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.flowSmoothTex || this.flowTex || this.currTexture);
    gl.uniform1i(this.uFlowTexLoc, 2);

    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.ambiCurrTex || this.currTexture);
    gl.uniform1i(this.uAmbiTexLoc, 3);

    if (this.lutPreset !== "off" && this.uploadedLutId !== this.lutPreset) {
      this.syncLutTexture();
    }
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex || this.currTexture);
    gl.uniform1i(this.uLutTexLoc, 4);

    gl.uniform2f(this.uTexelSizeLoc, 1.0 / srcW, 1.0 / srcH);
    gl.uniform2f(this.uLowTexelSizeLoc, 1.0 / FLOW_WIDTH, 1.0 / FLOW_HEIGHT);
    gl.uniform4f(
      this.uVideoRectLoc,
      this.currentVideoRect[0],
      this.currentVideoRect[1],
      this.currentVideoRect[2],
      this.currentVideoRect[3]
    );

    let enhanceInt = 0;
    if (this.mode === "deband") enhanceInt = 1;
    else if (this.mode === "cas") enhanceInt = 2;
    else if (this.mode === "max") enhanceInt = 3;
    else if (this.mode === "cinema_hdr") enhanceInt = 4;

    let upscaleInt = 0;
    if (this.upscaleMode === "cinema") upscaleInt = 1;
    else if (this.upscaleMode === "anime") upscaleInt = 2;

    let boostInt = 0;
    if (activeBoost === "smooth") boostInt = 1;
    else if (activeBoost === "flow" && this.flowResourcesAllocated) boostInt = 2;
    else if (activeBoost === "flow") boostInt = 1;

    gl.uniform1i(this.uEnhanceModeLoc, enhanceInt);
    gl.uniform1i(this.uUpscaleModeLoc, upscaleInt);
    gl.uniform1i(this.uBoostModeLoc, boostInt);
    gl.uniform1i(this.uSplitCompareLoc, this.splitCompare ? 1 : 0);
    gl.uniform1f(this.uSplitPosLoc, this.splitComparePos);
    gl.uniform1i(this.uAmbilightLoc, this.ambilight && this.ambiPrimed ? 1 : 0);
    // Compute exact aspect-preserving UltraWide Auto-Crop when enabled (disabled if Ambilight active)
    let cropX = 1.0;
    let cropY = 0.0;
    if (this.autoCrop && !this.ambilight && this.detectedBarFrac >= 0.03) {
      cropY = this.detectedBarFrac;
      const activeH = Math.max(0.5, 1.0 - 2.0 * cropY);
      const vidAspect =
        this.video.videoWidth > 0 && this.video.videoHeight > 0
          ? this.video.videoWidth / (this.video.videoHeight * activeH)
          : 2.39;
      const canvasAspect =
        this.canvas.width > 0 && this.canvas.height > 0
          ? this.canvas.width / this.canvas.height
          : 16 / 9;
      cropX = Math.min(1.0, Math.max(0.65, canvasAspect / vidAspect));
    }
    gl.uniform2f(this.uCropScaleLoc, cropX, cropY);
    gl.uniform1i(this.uHdrToneMapLoc, this.hdrToneMap ? 1 : 0);
    gl.uniform1i(this.uSmartVibranceLoc, this.smartVibrance ? 1 : 0);
    gl.uniform1i(this.uFilmGrainLoc, this.filmGrain ? 1 : 0);
    gl.uniform1i(this.uFilmHalationLoc, this.filmHalation ? 1 : 0);
    gl.uniform1f(this.uPhaseLoc, phase);
    gl.uniform1f(this.uFrameSeedLoc, this.frameSeedCounter);
    gl.uniform1f(this.uSharpnessLoc, this.sharpness);
    gl.uniform1f(this.uDebandThresholdLoc, this.debandThreshold);
    gl.uniform1f(this.uHardBarFracLoc, this.ambilight ? this.detectedBarFrac : 0.0);
    gl.uniform1f(this.uLutSizeLoc, this.lutTex && this.lutPreset !== "off" ? this.lutSize : 0.0);
    gl.uniform1f(this.uLutIntensityLoc, this.lutIntensity);

    gl.drawArrays(gl.TRIANGLES, 0, 6);

    this.outputFrameCounter++;

    const elapsedMs = wallNow - this.lastFpsWindowTime;
    if (elapsedMs >= 800) {
      const nextOutFps = Math.round((this.outputFrameCounter * 1000) / elapsedMs);
      const nextSrcFps = Math.max(
        1,
        Math.round((this.decodedFrameCounter * 1000) / elapsedMs)
      );
      this.outputFrameCounter = 0;
      this.decodedFrameCounter = 0;
      this.lastFpsWindowTime = wallNow;

      if (nextSrcFps >= 12 && nextSrcFps <= 120) {
        this.sourceFps = nextSrcFps;
      }

      if (this.outputFps !== nextOutFps || this.onFpsUpdate) {
        this.outputFps = nextOutFps;
        this.onFpsUpdate?.(nextOutFps, this.sourceFps);
      }

      if (
        activeBoost === "flow" &&
        !this.runtimeDowngradedFlow &&
        !this.video.paused &&
        (this.video.playbackRate || 1) >= 0.9 &&
        nextSrcFps >= 21 &&
        nextOutFps > 0 &&
        nextOutFps < 30
      ) {
        this.lowFpsStrikeCount++;
        if (this.lowFpsStrikeCount >= 5) {
          this.lowFpsStrikeCount = 0;
          this.runtimeDowngradedFlow = true;
          this.onPerformanceDrop?.();
        }
      } else {
        this.lowFpsStrikeCount = 0;
      }
    }

    if (this.onFrameSuccess && !this.hasReportedSuccess) {
      this.hasReportedSuccess = true;
      this.onFrameSuccess();
    }
  }

  public destroy() {
    this.isDestroyed = true;
    this.canvas.removeEventListener("webglcontextlost", this.handleContextLost, false);
    this.canvas.removeEventListener("webglcontextrestored", this.handleContextRestored, false);
    this.stop();
    this.video.removeEventListener("pause", this.onVideoPause);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.resizeRafId !== null) {
      cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    const gl = this.gl;
    if (gl) {
      if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer);
      if (this.mainPass) gl.deleteProgram(this.mainPass.program);
      if (this.downscalePass) gl.deleteProgram(this.downscalePass.program);
      if (this.flowPass) gl.deleteProgram(this.flowPass.program);
      if (this.flowSmoothPass) gl.deleteProgram(this.flowSmoothPass.program);
      if (this.ambiPass) gl.deleteProgram(this.ambiPass.program);
      if (this.currTexture) gl.deleteTexture(this.currTexture);
      if (this.prevTexture) gl.deleteTexture(this.prevTexture);
      if (this.currLowTex) gl.deleteTexture(this.currLowTex);
      if (this.prevLowTex) gl.deleteTexture(this.prevLowTex);
      if (this.currCoarseTex) gl.deleteTexture(this.currCoarseTex);
      if (this.prevCoarseTex) gl.deleteTexture(this.prevCoarseTex);
      if (this.coarseFlowTex) gl.deleteTexture(this.coarseFlowTex);
      if (this.flowTex) gl.deleteTexture(this.flowTex);
      if (this.flowBwdTex) gl.deleteTexture(this.flowBwdTex);
      if (this.flowSmoothTex) gl.deleteTexture(this.flowSmoothTex);
      if (this.ambiCurrTex) gl.deleteTexture(this.ambiCurrTex);
      if (this.ambiPrevTex) gl.deleteTexture(this.ambiPrevTex);
      if (this.lutTex) gl.deleteTexture(this.lutTex);
      if (this.currLowFbo) gl.deleteFramebuffer(this.currLowFbo);
      if (this.prevLowFbo) gl.deleteFramebuffer(this.prevLowFbo);
      if (this.currCoarseFbo) gl.deleteFramebuffer(this.currCoarseFbo);
      if (this.prevCoarseFbo) gl.deleteFramebuffer(this.prevCoarseFbo);
      if (this.coarseFlowFbo) gl.deleteFramebuffer(this.coarseFlowFbo);
      if (this.flowFbo) gl.deleteFramebuffer(this.flowFbo);
      if (this.flowBwdFbo) gl.deleteFramebuffer(this.flowBwdFbo);
      if (this.flowSmoothFbo) gl.deleteFramebuffer(this.flowSmoothFbo);
      if (this.ambiCurrFbo) gl.deleteFramebuffer(this.ambiCurrFbo);
      if (this.ambiPrevFbo) gl.deleteFramebuffer(this.ambiPrevFbo);
    }
    this.quadBuffer = null;
    this.mainPass = null;
    this.downscalePass = null;
    this.flowPass = null;
    this.flowSmoothPass = null;
    this.ambiPass = null;
    this.currTexture = null;
    this.prevTexture = null;
    this.currLowTex = null;
    this.prevLowTex = null;
    this.currCoarseTex = null;
    this.prevCoarseTex = null;
    this.coarseFlowTex = null;
    this.flowTex = null;
    this.flowBwdTex = null;
    this.flowSmoothTex = null;
    this.ambiCurrTex = null;
    this.ambiPrevTex = null;
    this.lutTex = null;
    this.uploadedLutId = null;
    this.lutSize = 0;
    this.currLowFbo = null;
    this.prevLowFbo = null;
    this.currCoarseFbo = null;
    this.prevCoarseFbo = null;
    this.coarseFlowFbo = null;
    this.flowFbo = null;
    this.flowBwdFbo = null;
    this.flowSmoothFbo = null;
    this.ambiCurrFbo = null;
    this.ambiPrevFbo = null;
    this.flowResourcesAllocated = false;
    this.ambiResourcesAllocated = false;
    this.prevTextureAllocated = false;
    if (this.sceneCutCtx) {
      this.sceneCutCtx.canvas.width = 0;
      this.sceneCutCtx.canvas.height = 0;
      this.sceneCutCtx = null;
    }
    if (this.letterboxCtx) {
      this.letterboxCtx.canvas.width = 0;
      this.letterboxCtx.canvas.height = 0;
      this.letterboxCtx = null;
    }
    this.prevSceneLuma = null;

    this.canvas.width = 1;
    this.canvas.height = 1;
    const canvasRef = this.canvas as HTMLCanvasElement & {
      __rdxActiveRenderer?: VideoShaderRenderer;
    };
    const glRef = gl;
    this.gl = null;

    if (glRef && typeof window !== "undefined") {
      window.setTimeout(() => {
        if (!canvasRef.isConnected && canvasRef.__rdxActiveRenderer === this) {
          try {
            glRef.getExtension("WEBGL_lose_context")?.loseContext();
          } catch {}
        }
      }, 150);
    }
  }
}
