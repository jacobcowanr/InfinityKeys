"use client";

import { useEffect, useRef, useState } from "react";
import { InfinityMark } from "./infinity-mark";

/**
 * 3D InfinityKeys mark with a subtle, softly diffused light glowing as it
 * travels continuously around the figure-eight loop.
 */
export function HeroFailover() {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      if (disposed) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "low-power",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      el.appendChild(renderer.domElement);

      const cv = renderer.domElement;
      cv.draggable = false;
      cv.style.cssText =
        "width:100%;height:100%;display:block;touch-action:pan-y;user-select:none;-webkit-user-select:none";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
      camera.position.set(0, -0.06, 8.35);

      // Lemniscate path with a smooth z-twist so the crossing separates cleanly in 3D.
      const pts: InstanceType<typeof THREE.Vector3>[] = [];
      const N = 260;
      for (let i = 0; i < N; i++) {
        const t = (i / N) * Math.PI * 2;
        const d = 1 + Math.sin(t) ** 2;
        pts.push(
          new THREE.Vector3(
            (2.45 * Math.cos(t)) / d,
            (2.85 * Math.sin(t) * Math.cos(t)) / d,
            0.5 * Math.sin(t),
          ),
        );
      }
      const curve = new THREE.CatmullRomCurve3(pts, true);

      const tubeGeo = new THREE.TubeGeometry(curve, 360, 0.23, 40, true);
      const auraGeo = new THREE.TubeGeometry(curve, 360, 0.3, 32, true);

      const mark = new THREE.Group();
      scene.add(mark);

      const sharedUniforms = {
        uPhase: { value: 0 },
      };

      const tubeVertexShader = /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        varying float vLocalX;

        void main() {
          vUv = uv;
          vLocalX = position.x;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPosition.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPosition;
        }
      `;

      // Smooth 3D sculpted tube with studio shading and a soft, broad internal glow wave.
      const tubeMat = new THREE.ShaderMaterial({
        uniforms: sharedUniforms,
        vertexShader: tubeVertexShader,
        fragmentShader: /* glsl */ `
          uniform float uPhase;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;
          varying float vLocalX;

          float wrappedDist(float a, float b) {
            return abs(fract(a - b + 0.5) - 0.5);
          }

          void main() {
            float k = clamp((vLocalX + 2.55) / 5.1, 0.0, 1.0);
            vec3 n = normalize(vNormalView);
            vec3 viewDir = normalize(vViewPos);
            float ndotv = max(0.0, dot(n, viewDir));

            // Brand gradient: blue -> indigo -> violet
            vec3 cBlue = vec3(0.192, 0.471, 0.886);
            vec3 cIndigo = vec3(0.341, 0.329, 0.855);
            vec3 cViolet = vec3(0.537, 0.227, 0.851);
            vec3 baseColor = k < 0.5
              ? mix(cBlue, cIndigo, k * 2.0)
              : mix(cIndigo, cViolet, (k - 0.5) * 2.0);

            // Smooth 3D lighting (key, cool fill, soft hemisphere + specular sheen)
            vec3 keyDir = normalize(vec3(0.45, 0.72, 0.82));
            vec3 fillDir = normalize(vec3(-0.58, -0.45, 0.52));
            float diffKey = max(0.0, dot(n, keyDir));
            float diffFill = max(0.0, dot(n, fillDir));
            float hemi = 0.5 + 0.5 * n.y;

            vec3 halfKey = normalize(keyDir + viewDir);
            float specBroad = pow(max(0.0, dot(n, halfKey)), 22.0) * 0.28;
            float specCrisp = pow(max(0.0, dot(n, halfKey)), 76.0) * 0.32;
            float fresnel = pow(1.0 - ndotv, 2.6);

            vec3 lit = baseColor * (0.44 + 0.32 * hemi + 0.56 * diffKey + 0.18 * diffFill);
            lit += mix(baseColor, vec3(0.86, 0.91, 1.0), 0.55) * fresnel * 0.22;
            lit += vec3(0.95, 0.97, 1.0) * (specBroad + specCrisp);

            // Subtle, wide, softly feathered glow traveling smoothly around the loop.
            float d = wrappedDist(vUv.x, uPhase);
            float glowWave = exp(-d * d * 24.0);
            float innerDepth = 0.42 + 0.58 * pow(ndotv, 1.15);
            float softGlow = glowWave * innerDepth;

            vec3 glowTint = k < 0.5
              ? mix(vec3(0.56, 0.88, 1.0), vec3(0.74, 0.80, 1.0), k * 2.0)
              : mix(vec3(0.74, 0.80, 1.0), vec3(0.90, 0.72, 1.0), (k - 0.5) * 2.0);

            vec3 finalColor = mix(lit, mix(glowTint, vec3(0.97, 0.985, 1.0), 0.35), softGlow * 0.58);
            finalColor += glowTint * softGlow * 0.24;

            gl_FragColor = vec4(finalColor, 1.0);
          }
        `,
      });

      // Soft, feathered outer shimmer that gently follows the passing glow without hard edges.
      const auraMat = new THREE.ShaderMaterial({
        uniforms: sharedUniforms,
        vertexShader: tubeVertexShader,
        fragmentShader: /* glsl */ `
          uniform float uPhase;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;
          varying float vLocalX;

          float wrappedDist(float a, float b) {
            return abs(fract(a - b + 0.5) - 0.5);
          }

          void main() {
            float k = clamp((vLocalX + 2.55) / 5.1, 0.0, 1.0);
            vec3 n = normalize(vNormalView);
            vec3 viewDir = normalize(vViewPos);
            float ndotv = max(0.0, dot(n, viewDir));
            float radialFade = pow(ndotv, 2.35);

            float d = wrappedDist(vUv.x, uPhase);
            float glowWave = exp(-d * d * 22.0);

            vec3 glowCol = mix(vec3(0.38, 0.74, 1.0), vec3(0.74, 0.48, 1.0), k);
            float alpha = radialFade * glowWave * 0.22;

            gl_FragColor = vec4(glowCol, alpha);
          }
        `,
        transparent: true,
        depthWrite: false,
      });

      const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
      tubeMesh.renderOrder = 1;
      mark.add(tubeMesh);

      const auraMesh = new THREE.Mesh(auraGeo, auraMat);
      auraMesh.renderOrder = 2;
      mark.add(auraMesh);

      // Key bits (the toothed end of a key) at the bottom of each lobe.
      const bitPts: [number, number][] = [
        [0, 0],
        [28, 0],
        [28, 10],
        [20, 10],
        [20, 18],
        [14, 18],
        [14, 10],
        [6, 10],
        [6, 22],
        [0, 22],
        [0, 10],
      ];
      const bitShape = new THREE.Shape();
      bitPts.forEach(([x, y], i) => {
        const X = (x - 14) * 0.028;
        const Y = -(y + 3) * 0.028;
        if (i) bitShape.lineTo(X, Y);
        else bitShape.moveTo(X, Y);
      });
      bitShape.closePath();
      const bitGeo = new THREE.ExtrudeGeometry(bitShape, {
        depth: 0.28,
        bevelEnabled: true,
        bevelSize: 0.028,
        bevelThickness: 0.028,
        bevelSegments: 3,
      });
      bitGeo.translate(0, 0, -0.14);

      const c1 = new THREE.Color("#3178E2");
      const c2 = new THREE.Color("#5754DA");
      const c3 = new THREE.Color("#893AD9");
      const colorAtX = (x: number, out = new THREE.Color()) => {
        const k = Math.min(1, Math.max(0, (x + 2.55) / 5.1));
        if (k < 0.5) out.copy(c1).lerp(c2, k * 2);
        else out.copy(c2).lerp(c3, (k - 0.5) * 2);
        return out;
      };

      const uKeys = [0, 0];
      const keyMats: InstanceType<typeof THREE.MeshStandardMaterial>[] = [];
      const keyGlowColors: InstanceType<typeof THREE.Color>[] = [
        new THREE.Color("#7dd3fc"),
        new THREE.Color("#d8b4fe"),
      ];

      [0, 1].forEach((i) => {
        let bestU = 0;
        let best = curve.getPointAt(0);
        for (let k = 0; k < 400; k++) {
          const u = k / 400;
          const q = curve.getPointAt(u);
          if ((i ? q.x > 0 : q.x < 0) && q.y < best.y) {
            best = q;
            bestU = u;
          }
        }
        uKeys[i] = bestU;
        const baseColor = colorAtX(best.x);
        const kMat = new THREE.MeshStandardMaterial({
          color: baseColor,
          roughness: 0.22,
          metalness: 0.36,
          emissive: keyGlowColors[i],
          emissiveIntensity: 0.04,
        });
        keyMats.push(kMat);

        const pivot = new THREE.Group();
        pivot.position.set(best.x, best.y - 0.02, best.z);
        pivot.rotation.z = i ? 0.24 : -0.24;
        const g = new THREE.Mesh(bitGeo, kMat);
        if (i) g.rotation.y = Math.PI;
        pivot.add(g);
        mark.add(pivot);
      });

      const travelLight = new THREE.PointLight("#bae6fd", 9, 4.2, 1.8);
      mark.add(travelLight);

      scene.add(new THREE.HemisphereLight("#f4f6ff", "#291c59", 0.95));
      const keyLight = new THREE.DirectionalLight("#ffffff", 1.85);
      keyLight.position.set(3, 5, 6);
      scene.add(keyLight);
      const fillLight = new THREE.DirectionalLight("#e0e7ff", 0.65);
      fillLight.position.set(-4, -3, 4);
      scene.add(fillLight);
      const rimPurple = new THREE.PointLight("#893AD9", 16, 20);
      rimPurple.position.set(-4, -2, -3);
      scene.add(rimPurple);
      const rimBlue = new THREE.PointLight("#3178E2", 16, 20);
      rimBlue.position.set(4, 2, -3);
      scene.add(rimBlue);

      mark.rotation.y = 0.36;
      mark.rotation.x = 0.14;

      let tiltX = 0;
      let tiltY = 0;
      let curTiltX = 0;
      let curTiltY = 0;
      let phase = 0;
      let raf = 0;
      let lastT = performance.now();
      // Off-screen, the loop stops. With reduced motion, it draws one still frame and never loops.
      let visible = true;

      const cyanGlow = new THREE.Color("#93c5fd");
      const violetGlow = new THREE.Color("#d8b4fe");

      const updateLightAlongCurve = (uNow: number) => {
        const p = curve.getPointAt(uNow);
        travelLight.position.copy(p);
        const k = Math.min(1, Math.max(0, (p.x + 2.55) / 5.1));
        travelLight.color.copy(cyanGlow).lerp(violetGlow, k);

        uKeys.forEach((uk, idx) => {
          const raw = Math.abs(uNow - uk);
          const dist = Math.min(raw, 1 - raw);
          const pulse = Math.exp(-dist * dist * 34);
          keyMats[idx]!.emissiveIntensity = 0.04 + pulse * 0.42;
        });
      };

      const render = (now: number) => {
        raf = 0;
        const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;

        phase = (phase + dt * 0.2) % 1;
        sharedUniforms.uPhase.value = phase;
        updateLightAlongCurve(phase);

        if (!reduce) {
          curTiltX += (tiltX - curTiltX) * 0.1;
          curTiltY += (tiltY - curTiltY) * 0.1;
          mark.rotation.y = 0.36 + Math.sin(now / 2600) * 0.12 + curTiltY;
          mark.rotation.x = 0.14 + curTiltX;
          mark.position.y = Math.sin(now / 1600) * 0.05;
        }

        renderer.render(scene, camera);
        if (!disposed && !reduce && visible) {
          raf = requestAnimationFrame(render);
        }
      };

      const resize = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        if (!w || !h) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        if (!raf) renderer.render(scene, camera);
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(el);

      const io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible && !raf && !reduce && !disposed) {
          lastT = performance.now();
          raf = requestAnimationFrame(render);
        }
      });
      io.observe(el);

      const onPointerMove = (e: PointerEvent) => {
        if (reduce) return;
        const r = cv.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          tiltY = ((e.clientX - r.left) / r.width - 0.5) * 0.32;
          tiltX = ((e.clientY - r.top) / r.height - 0.5) * 0.2;
        }
      };
      const onPointerLeave = () => {
        tiltX = 0;
        tiltY = 0;
      };

      cv.addEventListener("pointermove", onPointerMove);
      cv.addEventListener("pointerleave", onPointerLeave);

      render(performance.now());
      setReady(true);

      cleanup = () => {
        cancelAnimationFrame(raf);
        raf = 0;
        ro.disconnect();
        io.disconnect();
        cv.removeEventListener("pointermove", onPointerMove);
        cv.removeEventListener("pointerleave", onPointerLeave);
        tubeGeo.dispose();
        auraGeo.dispose();
        bitGeo.dispose();
        tubeMat.dispose();
        auraMat.dispose();
        keyMats.forEach((m) => m.dispose());
        renderer.dispose();
        cv.remove();
      };
    })().catch(() => {});

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <div
      className="failover"
      role="img"
      aria-label="3D InfinityKeys mark with a subtle glow traveling smoothly around the loop."
    >
      <div className="failover-stage" ref={host}>
        {!ready && <InfinityMark className="failover-fallback" />}
      </div>
    </div>
  );
}
