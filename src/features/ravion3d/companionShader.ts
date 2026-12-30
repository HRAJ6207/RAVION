import * as THREE from 'three';

export interface CompanionMaterialUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uMap: THREE.IUniform<THREE.Texture>;
  uOpacity: THREE.IUniform<number>;
  uEdgeLow: THREE.IUniform<number>;
  uEdgeHigh: THREE.IUniform<number>;
  uAlphaDiscard: THREE.IUniform<number>;
  uRimGain: THREE.IUniform<number>;
  uRimPower: THREE.IUniform<number>;
  uPulse: THREE.IUniform<number>;
  uAlert: THREE.IUniform<number>;
  uBrightness: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uOpacity;
  uniform float uEdgeLow;
  uniform float uEdgeHigh;
  uniform float uAlphaDiscard;
  uniform float uRimGain;
  uniform float uRimPower;
  uniform float uPulse;
  uniform float uAlert;
  uniform float uBrightness;
  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec4 texel = texture2D(uMap, vUv);

    float rawAlpha = texel.a;
    float feathered = smoothstep(uEdgeLow, uEdgeHigh, rawAlpha);
    float finalAlpha = feathered * uOpacity;

    if (finalAlpha < uAlphaDiscard) {
      discard;
    }

    vec3 V = normalize(vViewPos);
    vec3 N = normalize(vNormalView);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), uRimPower);

    float edgeMask = clamp(1.0 - smoothstep(uEdgeHigh, 1.0, rawAlpha), 0.0, 1.0);
    float scanBand = 0.5 + 0.5 * sin(vUv.y * 90.0 - uTime * 2.4);
    float rimScalar = (fresnel * uRimGain + edgeMask * (0.24 + uPulse * 0.38 + uAlert * 0.62 * scanBand));

    vec3 baseSample = texel.rgb * uBrightness;
    vec3 rimContribution = vec3(0.08, 0.72, 1.0) * rimScalar;
    vec3 alertShift = vec3(0.95, 0.25, 0.35) * (uAlert * edgeMask * 0.45 * scanBand);
    vec3 outLinear = baseSample + (rimContribution + alertShift) * feathered;

    // Premultiplied alpha output
    gl_FragColor = vec4(outLinear * finalAlpha, finalAlpha);
  }
`;

export function createCompanionMaterial(texture: THREE.Texture): THREE.ShaderMaterial {
  const uniforms: CompanionMaterialUniforms = {
    uMap: { value: texture },
    uOpacity: { value: 0.0 },
    uEdgeLow: { value: 0.08 },
    uEdgeHigh: { value: 0.42 },
    uAlphaDiscard: { value: 0.015 },
    uRimGain: { value: 0.22 },
    uRimPower: { value: 2.6 },
    uPulse: { value: 0.0 },
    uAlert: { value: 0.0 },
    uBrightness: { value: 1.0 },
    uTime: { value: 0.0 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}
