import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Lock, RotateCcw, Target, Unlock } from 'lucide-react';
import { assetUrl } from '../assetUrl';
import { DroneAssembly } from './DroneAssembly';

type FlightKey = 'forward' | 'back' | 'left' | 'right' | 'up' | 'down';

const KEY_MAP: Record<string, FlightKey> = {
  w: 'forward',
  ArrowUp: 'forward',
  s: 'back',
  ArrowDown: 'back',
  a: 'left',
  ArrowLeft: 'left',
  d: 'right',
  ArrowRight: 'right',
  ' ': 'up',
  e: 'up',
  c: 'down',
  Control: 'down'
};

function addTrainingCourse(scene: THREE.Scene) {
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(180, 180),
    new THREE.MeshStandardMaterial({ color: 0x0f1926, roughness: 0.96 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.06;
  ground.receiveShadow = true;
  scene.add(ground);

  const grid = new THREE.GridHelper(180, 90, 0x38bdf8, 0x1e2d42);
  grid.position.y = -0.045;
  scene.add(grid);

  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(4.5, 4.5, 0.22, 48),
    new THREE.MeshStandardMaterial({ color: 0x1a2636, roughness: 0.72, metalness: 0.25 })
  );
  pad.position.set(0, 0.06, 0);
  pad.receiveShadow = true;
  scene.add(pad);

  const padMark = new THREE.Mesh(
    new THREE.RingGeometry(3.2, 3.35, 64),
    new THREE.MeshBasicMaterial({ color: 0xf5a623, side: THREE.DoubleSide })
  );
  padMark.rotation.x = -Math.PI / 2;
  padMark.position.y = 0.18;
  scene.add(padMark);

  const addGate = (x: number, y: number, z: number, rotY: number, tint: number) => {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.3, 0.12, 14, 48),
      new THREE.MeshStandardMaterial({
        color: tint,
        emissive: tint,
        emissiveIntensity: 0.28,
        roughness: 0.35,
        metalness: 0.5
      })
    );
    ring.position.set(x, y, z);
    ring.rotation.y = rotY;
    ring.castShadow = true;
    scene.add(ring);
    return ring;
  };

  // 8 gates at varied distances, planes/tilts, and some moving dynamically
  type GateItem = {
    mesh: THREE.Mesh;
    basePos: THREE.Vector3;
    moveAxis: 'none' | 'y' | 'radial';
    moveAmp: number;
    moveSpeed: number;
    phase: number;
  };
  const gates: GateItem[] = [];
  const count = 8;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    const radius = 16 + (i % 3) * 10 + (i % 2) * 3; // varied: 16m, 29m, 36m, 19m...
    const gx = Math.cos(angle) * radius;
    const gz = Math.sin(angle) * radius;
    const gy = 3.0 + (i % 4) * 1.1;
    const tint = i === count - 1 ? 0x34d399 : i % 2 === 0 ? 0xf5a623 : 0x38bdf8;
    const mesh = addGate(gx, gy, gz, -angle + (i % 2 === 0 ? 0.25 : -0.25), tint);
    mesh.rotation.x = ((i % 3) - 1) * 0.28; // tilted planes
    mesh.rotation.z = ((i % 2 === 0 ? 1 : -1) * 0.18);
    gates.push({
      mesh,
      basePos: new THREE.Vector3(gx, gy, gz),
      moveAxis: i % 3 === 1 ? 'y' : i % 3 === 2 ? 'radial' : 'none',
      moveAmp: 1.6 + (i % 2) * 0.8,
      moveSpeed: 1.1 + (i % 3) * 0.35,
      phase: i * 0.9
    });
  }

  const beaconGeometry = new THREE.CylinderGeometry(0.12, 0.18, 1.5, 12);
  const beaconMaterial = new THREE.MeshStandardMaterial({
    color: 0xf5a623,
    emissive: 0xf5a623,
    emissiveIntensity: 0.2,
    roughness: 0.45
  });
  for (const z of [-8, -28, -48]) {
    const beacon = new THREE.Mesh(beaconGeometry, beaconMaterial);
    beacon.position.set(0, 0.75, z);
    scene.add(beacon);
  }
  return gates;
}

export function FlightSimulator() {
  const hostRef = useRef<HTMLDivElement>(null);
  const keyState = useRef(new Set<FlightKey>());
  const mouse = useRef({ yaw: 0, pitch: -0.05 });
  const touchLook = useRef<{ id: number; x: number; y: number } | null>(null);
  const resetCourseRef = useRef<() => void>(() => undefined);

  const [active, setActive] = useState(true);
  const activeRef = useRef(active);
  activeRef.current = active;

  const [locked, setLocked] = useState(false);
  const [progress, setProgress] = useState(0);
  const [telemetry, setTelemetry] = useState({ altitude: 0, speed: 0, battery: 100 });
  const [notice, setNotice] = useState('Взлетай, пройди двое ворот и вернись на площадку');

  const toggleShiftLock = useCallback(() => {
    const canvas = hostRef.current?.querySelector('canvas');
    if (!canvas) return;
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock?.();
    } else {
      canvas.requestPointerLock?.();
    }
  }, []);

  const start = useCallback(() => {
    setActive(true);
    setNotice('Shift — фиксация обзора (Shift Lock), WASD — полёт, Пробел/C — высота');
    const canvas = hostRef.current?.querySelector('canvas');
    requestAnimationFrame(() => canvas?.requestPointerLock?.());
  }, []);

  const reset = useCallback(() => {
    setActive(false);
    setProgress(0);
    setTelemetry({ altitude: 0, speed: 0, battery: 100 });
    setNotice('Взлетай, пройди двое ворот и вернись на площадку');
    keyState.current.clear();
    mouse.current = { yaw: 0, pitch: -0.05 };
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    resetCourseRef.current();
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b12);
    scene.fog = new THREE.FogExp2(0x070b12, 0.011);

    const camera = new THREE.PerspectiveCamera(72, host.clientWidth / Math.max(host.clientHeight, 1), 0.1, 300);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    host.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.9);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfef3c7, 1.35);
    sun.position.set(18, 32, 16);
    sun.castShadow = true;
    scene.add(sun);

    const gates = addTrainingCourse(scene);
    const drone = new DroneAssembly();
    drone.root.position.set(0, 0.35, 0);
    drone.root.scale.setScalar(2.2);
    scene.add(drone.root);
    drone.loadModel(assetUrl('models/drone.glb')).then(() => {
      drone.setFlightAppearance(true);
    });

    const droneLight = new THREE.PointLight(0xffffff, 2.5, 12);
    droneLight.position.set(0, 2.5, 1.5);
    drone.root.add(droneLight);

    const pos = new THREE.Vector3(0, 0.35, 0);
    const vel = new THREE.Vector3();
    let passedGates = 0;
    let battery = 100;

    resetCourseRef.current = () => {
      pos.set(0, 0.35, 0);
      vel.set(0, 0, 0);
      passedGates = 0;
      battery = 100;
      drone.root.position.copy(pos);
      drone.root.rotation.set(0, 0, 0);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && activeRef.current) {
        e.preventDefault();
        toggleShiftLock();
        return;
      }
      const mapped = KEY_MAP[e.key] ?? KEY_MAP[e.key.toLowerCase()];
      if (mapped) {
        keyState.current.add(mapped);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const mapped = KEY_MAP[e.key] ?? KEY_MAP[e.key.toLowerCase()];
      if (mapped) {
        keyState.current.delete(mapped);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== renderer.domElement) return;
      mouse.current.yaw -= e.movementX * 0.0024;
      mouse.current.pitch = THREE.MathUtils.clamp(mouse.current.pitch - e.movementY * 0.002, -1.05, 0.85);
    };

    const onPointerLockChange = () => {
      setLocked(document.pointerLockElement === renderer.domElement);
    };

    const onResize = () => {
      if (!host) return;
      camera.aspect = host.clientWidth / Math.max(host.clientHeight, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('resize', onResize);

    let raf = 0;
    let last = performance.now();
    let hudTick = 0;

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;

      if (activeRef.current) {
        const forward = new THREE.Vector3(-Math.sin(mouse.current.yaw), 0, -Math.cos(mouse.current.yaw));
        const right = new THREE.Vector3(Math.cos(mouse.current.yaw), 0, -Math.sin(mouse.current.yaw));
        const accel = new THREE.Vector3();

        if (keyState.current.has('forward')) accel.add(forward);
        if (keyState.current.has('back')) accel.sub(forward);
        if (keyState.current.has('right')) accel.add(right);
        if (keyState.current.has('left')) accel.sub(right);
        if (keyState.current.has('up')) accel.y += 1;
        if (keyState.current.has('down')) accel.y -= 1;

        if (accel.lengthSq() > 0) accel.normalize().multiplyScalar(18 * dt);
        vel.add(accel);
        vel.multiplyScalar(Math.pow(0.14, dt));
        pos.addScaledVector(vel, dt);
        pos.y = Math.max(0.35, Math.min(35, pos.y));
        pos.x = THREE.MathUtils.clamp(pos.x, -80, 80);
        pos.z = THREE.MathUtils.clamp(pos.z, -80, 80);

        drone.root.position.copy(pos);
        drone.root.rotation.y = mouse.current.yaw;
        battery = Math.max(0, battery - dt * (0.35 + vel.length() * 0.06));

        // Spin propellers
        const props = (drone as unknown as { propNodes?: { obj: THREE.Object3D; dir: number; spinAxis: 'y' | 'z' }[] }).propNodes;
        if (props) {
          const spinSpeed = 28 + vel.length() * 3.5;
          for (const p of props) {
            p.obj.rotation[p.spinAxis] += p.dir * dt * spinSpeed;
          }
        }

        // Animate moving gates
        const tSec = now * 0.001;
        for (const g of gates) {
          if (g.moveAxis === 'y') {
            g.mesh.position.y = g.basePos.y + Math.sin(tSec * g.moveSpeed + g.phase) * g.moveAmp;
          } else if (g.moveAxis === 'radial') {
            const offset = Math.sin(tSec * g.moveSpeed + g.phase) * g.moveAmp;
            g.mesh.position.x = g.basePos.x + Math.cos(g.phase) * offset;
            g.mesh.position.z = g.basePos.z + Math.sin(g.phase) * offset;
          }
        }

        // Check gates
        if (passedGates < gates.length) {
          const targetGate = gates[passedGates].mesh;
          if (pos.distanceTo(targetGate.position) < 2.6) {
            passedGates += 1;
            setProgress(passedGates);
            setNotice(
              passedGates === gates.length
                ? 'Оба кольца пройдены! Возвращайся на стартовую площадку.'
                : `Ворота ${passedGates}/${gates.length} пройдены!`
            );
          }
        } else if (passedGates === gates.length && pos.distanceTo(new THREE.Vector3(0, 0.35, 0)) < 4.2 && pos.y < 1.2) {
          setNotice('Задание выполнено! Посадка на площадку засчитана.');
        }
      }

      // First-person FPV camera mounted at the front of the 3D drone
      const forwardVec = new THREE.Vector3(-Math.sin(mouse.current.yaw), 0, -Math.cos(mouse.current.yaw));
      camera.position.copy(pos).add(new THREE.Vector3(0, 0.28, 0)).addScaledVector(forwardVec, 0.45);
      const lookDir = new THREE.Vector3(
        -Math.sin(mouse.current.yaw) * Math.cos(mouse.current.pitch),
        Math.sin(mouse.current.pitch),
        -Math.cos(mouse.current.yaw) * Math.cos(mouse.current.pitch)
      );
      camera.lookAt(camera.position.clone().add(lookDir));

      hudTick += dt;
      if (hudTick > 0.1) {
        hudTick = 0;
        setTelemetry({
          altitude: Number((pos.y - 0.35).toFixed(1)),
          speed: Number(vel.length().toFixed(1)),
          battery: Math.round(battery)
        });
      }

      renderer.render(scene, camera);
    };

    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
      host.removeChild(renderer.domElement);
    };
  }, [toggleShiftLock]);

  const bindTouchKey = (key: FlightKey) => ({
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      keyState.current.add(key);
    },
    onPointerUp: () => keyState.current.delete(key),
    onPointerLeave: () => keyState.current.delete(key),
    onPointerCancel: () => keyState.current.delete(key)
  });

  return (
    <div
      ref={hostRef}
      style={{ position: 'relative', width: '100%', height: '100%', touchAction: 'none' }}
      onTouchStart={(e) => {
        if (!active || e.touches.length === 0) return;
        const t = e.touches[0];
        touchLook.current = { id: t.identifier, x: t.clientX, y: t.clientY };
      }}
      onTouchMove={(e) => {
        if (!active || !touchLook.current) return;
        const t = Array.from(e.touches).find((item) => item.identifier === touchLook.current?.id);
        if (!t) return;
        const dx = t.clientX - touchLook.current.x;
        const dy = t.clientY - touchLook.current.y;
        touchLook.current = { id: t.identifier, x: t.clientX, y: t.clientY };
        mouse.current.yaw -= dx * 0.005;
        mouse.current.pitch = THREE.MathUtils.clamp(mouse.current.pitch - dy * 0.004, -1.05, 0.85);
      }}
      onTouchEnd={() => {
        touchLook.current = null;
      }}
    >
      <div className="flight-hud-top">
        <div className="hud-panel telemetry-strip">
          <div className="telemetry-item">
            <span className="telemetry-label">Высота</span>
            <span className="telemetry-val">{telemetry.altitude} м</span>
          </div>
          <div className="telemetry-item">
            <span className="telemetry-label">Скорость</span>
            <span className="telemetry-val">{telemetry.speed} м/с</span>
          </div>
          <div className="telemetry-item">
            <span className="telemetry-label">Заряд</span>
            <span className="telemetry-val">{telemetry.battery}%</span>
          </div>
          <div className="telemetry-item">
            <span className="telemetry-label">Ворота</span>
            <span className="telemetry-val">{progress}/8</span>
          </div>
        </div>

        <div className="hud-panel flight-notice">{notice}</div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {!active ? (
            <button type="button" className="hud-btn primary" onClick={start}>
              <Target size={16} />
              Старт FPV
            </button>
          ) : (
            <button
              type="button"
              className={`hud-btn ${locked ? 'active-lock' : ''}`}
              onClick={toggleShiftLock}
            >
              {locked ? <Lock size={16} /> : <Unlock size={16} />}
              {locked ? 'Shift Lock: ВКЛ' : 'Shift Lock: ВЫКЛ'}
            </button>
          )}
          <button type="button" className="hud-btn" onClick={reset} aria-label="Сбросить полёт">
            <RotateCcw size={16} />
            Сброс
          </button>
        </div>
      </div>

      {active && <div className="flight-crosshair" />}

      {active && (
        <div className="touch-controls">
          <div className="touch-pad">
            <div />
            <button type="button" className="touch-btn" {...bindTouchKey('forward')}>W</button>
            <div />
            <button type="button" className="touch-btn" {...bindTouchKey('left')}>A</button>
            <button type="button" className="touch-btn" {...bindTouchKey('back')}>S</button>
            <button type="button" className="touch-btn" {...bindTouchKey('right')}>D</button>
          </div>
          <div className="touch-alt-pad">
            <button type="button" className="touch-btn" {...bindTouchKey('up')}>▲</button>
            <button type="button" className="touch-btn" {...bindTouchKey('down')}>▼</button>
          </div>
        </div>
      )}
    </div>
  );
}
