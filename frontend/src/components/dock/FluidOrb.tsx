import React, { useEffect, useRef, useState } from 'react';
import { VoiceAssistantState } from '../../hooks/useVoiceAssistant';

interface FluidOrbProps {
  size?: number;
  voiceState?: VoiceAssistantState;
  activeTabColor?: string;
  disabled?: boolean;
  className?: string;
}

const VERT = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform float u_time;
uniform vec3 u_color;
uniform float u_energy;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.6;
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p *= 2.0;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float t = u_time * (0.24 + u_energy * 0.55);

  vec2 drift = vec2(
    sin(t) + 0.6 * sin(t * 1.7 + 1.3),
    cos(t * 0.8) + 0.6 * cos(t * 1.3 + 2.1)
  );

  vec2 p = vec2(uv.x * 1.8, uv.y * 1.0) + drift * (0.65 + u_energy * 0.35);
  vec2 q = vec2(fbm(p + drift), fbm(p + vec2(3.2, 1.5) - drift));
  float f = fbm(p + 1.2 * q);

  float g = clamp(1.0 - uv.y, 0.0, 1.0);
  float anchor = smoothstep(0.0, 0.32, uv.y);
  float shade = clamp(g + (f - 0.5) * 0.85 * anchor, 0.0, 1.0);

  vec3 white = vec3(0.98, 0.99, 1.0);
  vec3 light = mix(white, u_color, 0.54);
  vec3 deep = u_color * 0.85;

  vec3 col = white;
  col = mix(col, light, smoothstep(0.24, 0.5, shade));
  col = mix(col, deep, smoothstep(0.54, 0.88, shade));

  // Reflet spéculaire supérieur gauche façon verre liquide
  float rim = smoothstep(0.26, 0.02, distance(uv, vec2(0.32, 0.72)));
  col = mix(col, vec3(1.0), rim * 0.38);

  float edge = smoothstep(0.5, 0.47, distance(uv, vec2(0.5)));
  gl_FragColor = vec4(col * edge, edge);
}
`;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  const normalized = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(normalized, 16);
  if (Number.isNaN(n)) return [0.15, 0.39, 0.92];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Orbe fluide WebGL (fBM 3 octaves) servant de cœur vivant au Noyau Cristal :
 * serein au repos, corail énergique pendant la dictée vocale, cyan vif en phase d'analyse IA.
 * Bascule automatiquement en dégradé radial CSS si WebGL est indisponible ou si
 * prefers-reduced-motion est activé.
 */
export const FluidOrb: React.FC<FluidOrbProps> = ({
  size = 33,
  voiceState = 'idle',
  activeTabColor = '#2563eb',
  disabled = false,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);

  const resolvedColor = disabled
    ? '#64748b'
    : voiceState === 'recording'
      ? '#ef4444'
      : voiceState === 'analyzing'
        ? '#0ea5e9'
        : activeTabColor;

  const targetEnergy = disabled
    ? 0.04
    : voiceState === 'recording'
      ? 1.45
      : voiceState === 'analyzing'
        ? 1.8
        : 0.14;

  const colorRef = useRef(hexToRgb(resolvedColor));
  colorRef.current = hexToRgb(resolvedColor);

  const energyRef = useRef(targetEnergy);
  energyRef.current = targetEnergy;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    if (!gl) {
      setFallback(true);
      return;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) {
      setFallback(true);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) {
      setFallback(true);
      return;
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      setFallback(true);
      return;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const aPos = gl.getAttribLocation(prog, 'a_pos');
    const uRes = gl.getUniformLocation(prog, 'u_resolution');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uColor = gl.getUniformLocation(prog, 'u_color');
    const uEnergy = gl.getUniformLocation(prog, 'u_energy');

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    let raf = 0;
    let currentEnergy = energyRef.current;
    let currentColor = [...colorRef.current];
    const start = performance.now();
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const render = (now: number) => {
      currentEnergy += (energyRef.current - currentEnergy) * 0.08;
      currentColor[0] += (colorRef.current[0] - currentColor[0]) * 0.1;
      currentColor[1] += (colorRef.current[1] - currentColor[1]) * 0.1;
      currentColor[2] += (colorRef.current[2] - currentColor[2]) * 0.1;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, reduceMotion ? 1.2 : (now - start) / 1000);
      gl.uniform3f(uColor, currentColor[0], currentColor[1], currentColor[2]);
      gl.uniform1f(uEnergy, currentEnergy);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      if (!reduceMotion && !document.hidden) {
        raf = requestAnimationFrame(render);
      }
    };

    const handleVisibility = () => {
      if (!document.hidden && !reduceMotion) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(render);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', handleVisibility);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [size]);

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {fallback ? (
        <span
          className="block h-full w-full rounded-full"
          style={{
            background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${resolvedColor} 58%, #0f172a 115%)`,
          }}
        />
      ) : (
        <canvas
          ref={canvasRef}
          className="block rounded-full"
          style={{ width: size, height: size }}
        />
      )}
    </span>
  );
};
