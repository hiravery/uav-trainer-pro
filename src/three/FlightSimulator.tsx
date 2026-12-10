import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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
  const [isTouchDevice] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0
    );
  });
  const [crashed, setCrashed] = useState(false);
  const crashedRef = useRef(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapProgress, setMapProgress] = useState(0);
  const [timeOfDay, setTimeOfDay] = useState<'day' | 'evening' | 'night'>('day');
  const timeOfDayRef = useRef<'day' | 'evening' | 'night'>('day');
  const [windSpeed, setWindSpeed] = useState(0);
  const windSpeedRef = useRef(0);
  const [signalNoise, setSignalNoise] = useState(0);
  const touchLook = useRef<{ id: number; x: number; y: number } | null>(null);
  const stickInput = useRef({ moveX: 0, moveY: 0, alt: 0, yaw: 0 });
  const [leftKnob, setLeftKnob] = useState({ x: 0, y: 0 });
  const [rightKnob, setRightKnob] = useState({ x: 0, y: 0 });
  const leftStickTouchId = useRef<number | null>(null);
  const rightStickTouchId = useRef<number | null>(null);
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
    crashedRef.current = false;
    setCrashed(false);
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
    timeOfDayRef.current = timeOfDay;
  }, [timeOfDay]);

  useEffect(() => {
    windSpeedRef.current = windSpeed;
  }, [windSpeed]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.FogExp2(0x9bd3f0, 0.0065);

    const camera = new THREE.PerspectiveCamera(72, host.clientWidth / Math.max(host.clientHeight, 1), 0.1, 300);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    host.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xdff2ff, 0x3b4d3b, 0.85);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff5e0, 1.25);
    sun.position.set(18, 32, 16);
    sun.castShadow = true;
    scene.add(sun);

    const gates = addTrainingCourse(scene);
    const cityColliders: { mesh: THREE.Mesh; box: THREE.Box3 }[] = [];
    const streetLights: THREE.PointLight[] = [];
    const lampBulbs: THREE.MeshBasicMaterial[] = [];

    // Add streetlamp glow points across the city avenues for night/evening mode
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
    lampBulbs.push(lampMat);
    const lampCoords: [number, number][] = [
      [-24, -20], [24, -20], [-24, 20], [24, 20],
      [0, -36], [0, 36], [-36, 0], [36, 0]
    ];
    for (const [lx, lz] of lampCoords) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 8), lampMat);
      bulb.position.set(lx, 5.2, lz);
      bulb.visible = false;
      scene.add(bulb);

      const pt = new THREE.PointLight(0xfde047, 0, 24, 1.6);
      pt.position.set(lx, 5.0, lz);
      scene.add(pt);
      streetLights.push(pt);
    }
    const raycaster = new THREE.Raycaster();
    const collisionDirs = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1)
    ];

    const gltfLoader = new GLTFLoader();
    gltfLoader.load(
      assetUrl('models/low_poly_city-pack.glb'),
      (gltf) => {
        const city = gltf.scene;
        const rawBox = new THREE.Box3().setFromObject(city);
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const maxSpan = Math.max(rawSize.x, rawSize.z, 1);
        const targetSpan = 180;
        const scale = targetSpan / maxSpan;
        city.scale.setScalar(scale);

        const scaledBox = new THREE.Box3().setFromObject(city);
        const center = scaledBox.getCenter(new THREE.Vector3());
        city.position.set(-center.x, -scaledBox.min.y - 0.06, -center.z);
        city.updateMatrixWorld(true);

        const buildingPalette = [0x64748b, 0x94a3b8, 0xcbd5e1, 0x60a5fa, 0xf59e0b, 0xe2e8f0];
        let bColorIdx = 0;
        city.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
            const box = new THREE.Box3().setFromObject(obj);
            cityColliders.push({ mesh: obj, box });

            // Colorize untextured grey meshes based on name/size
            const mat = obj.material as THREE.MeshStandardMaterial;
            if (mat && !mat.map && mat.color) {
              const name = (obj.name + ' ' + (mat.name || '')).toLowerCase();
              const size = box.getSize(new THREE.Vector3());
              const cloned = mat.clone();
              if (name.includes('tree') || name.includes('pine') || name.includes('bush') || name.includes('leaf') || name.includes('grass')) {
                cloned.color.setHex(0x22c55e);
              } else if (name.includes('road') || name.includes('asphalt') || name.includes('street') || (size.y < 0.6 && size.x > 40)) {
                cloned.color.setHex(0x334155);
              } else if (name.includes('car') || name.includes('veh')) {
                cloned.color.setHex(0xef4444);
              } else if (size.y > 3) {
                cloned.color.setHex(buildingPalette[bColorIdx % buildingPalette.length]);
                bColorIdx += 1;
              }
              obj.material = cloned;
            }
          }
        });
        scene.add(city);
        setMapProgress(100);
        setMapLoaded(true);
      },
      (xhr) => {
        if (xhr.total > 0) {
          setMapProgress(Math.min(99, Math.round((xhr.loaded / xhr.total) * 100)));
        }
      },
      (err) => {
        console.warn('Could not load models/low_poly_city-pack.glb:', err);
        setMapLoaded(true);
      }
    );
    const drone = new DroneAssembly();
    drone.root.position.set(0, 18, 0);
    drone.root.scale.setScalar(2.2);
    scene.add(drone.root);
    drone.loadModel(assetUrl('models/drone.glb')).then(() => {
      drone.setFlightAppearance(true);
    });

    const droneLight = new THREE.PointLight(0xffffff, 2.5, 12);
    droneLight.position.set(0, 2.5, 1.5);
    drone.root.add(droneLight);

    const pos = new THREE.Vector3(0, 18, 0);
    const vel = new THREE.Vector3();
    let passedGates = 0;
    let battery = 100;

    resetCourseRef.current = () => {
      pos.set(0, 18, 0);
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
        // Update lighting & streetlamps for time of day
        const tod = timeOfDayRef.current;
        if (tod === 'day') {
          (scene.background as THREE.Color).setHex(0x87ceeb);
          (scene.fog as THREE.FogExp2).color.setHex(0x9bd3f0);
          (scene.fog as THREE.FogExp2).density = 0.0065;
          hemi.color.setHex(0xdff2ff);
          hemi.groundColor.setHex(0x3b4d3b);
          hemi.intensity = 0.85;
          sun.color.setHex(0xfff5e0);
          sun.intensity = 1.25;
          for (const pt of streetLights) pt.intensity = 0;
        } else if (tod === 'evening') {
          (scene.background as THREE.Color).setHex(0xc2410c);
          (scene.fog as THREE.FogExp2).color.setHex(0xea580c);
          (scene.fog as THREE.FogExp2).density = 0.008;
          hemi.color.setHex(0xfdba74);
          hemi.groundColor.setHex(0x1e1b4b);
          hemi.intensity = 0.65;
          sun.color.setHex(0xffedd5);
          sun.intensity = 0.95;
          for (const pt of streetLights) pt.intensity = 1.2;
        } else {
          (scene.background as THREE.Color).setHex(0x050811);
          (scene.fog as THREE.FogExp2).color.setHex(0x050811);
          (scene.fog as THREE.FogExp2).density = 0.011;
          hemi.color.setHex(0x1e293b);
          hemi.groundColor.setHex(0x020617);
          hemi.intensity = 0.35;
          sun.color.setHex(0x60a5fa);
          sun.intensity = 0.35;
          for (const pt of streetLights) pt.intensity = 3.2;
        }
      }

      if (crashedRef.current) {
        vel.y -= 18 * dt;
        vel.x *= Math.pow(0.25, dt);
        vel.z *= Math.pow(0.25, dt);
        pos.addScaledVector(vel, dt);
        if (pos.y <= 0.35) {
          pos.y = 0.35;
          vel.set(0, 0, 0);
        } else {
          drone.root.rotation.x += 4.5 * dt;
          drone.root.rotation.z += 3.2 * dt;
        }
        drone.root.position.copy(pos);
      } else if (activeRef.current) {
        const forward = new THREE.Vector3(-Math.sin(mouse.current.yaw), 0, -Math.cos(mouse.current.yaw));
        const right = new THREE.Vector3(Math.cos(mouse.current.yaw), 0, -Math.sin(mouse.current.yaw));
        const accel = new THREE.Vector3();

        if (keyState.current.has('forward')) accel.add(forward);
        if (keyState.current.has('back')) accel.sub(forward);
        if (keyState.current.has('right')) accel.add(right);
        if (keyState.current.has('left')) accel.sub(right);
        if (keyState.current.has('up')) accel.y += 1;
        if (keyState.current.has('down')) accel.y -= 1;

        // Analog virtual stick inputs (mobile)
        const s = stickInput.current;
        if (Math.abs(s.moveY) > 0.05) accel.addScaledVector(forward, -s.moveY);
        if (Math.abs(s.moveX) > 0.05) accel.addScaledVector(right, s.moveX);
        if (Math.abs(s.alt) > 0.05) accel.y += -s.alt;
        if (Math.abs(s.yaw) > 0.05) {
          mouse.current.yaw -= s.yaw * 2.2 * dt;
        }

        if (accel.lengthSq() > 0) accel.normalize().multiplyScalar(18 * dt);
        // Apply stronger wind drift and extra battery drain when flying against the wind
        const w = windSpeedRef.current;
        const windVec = new THREE.Vector3(w * 0.85, 0, Math.sin(now * 0.0008) * w * 0.35);
        if (w > 0) {
          vel.addScaledVector(windVec, dt);
        }
        vel.add(accel);
        vel.multiplyScalar(Math.pow(0.14, dt));
        pos.addScaledVector(vel, dt);
        pos.y = Math.max(0.35, Math.min(35, pos.y));
        pos.x = THREE.MathUtils.clamp(pos.x, -80, 80);
        pos.z = THREE.MathUtils.clamp(pos.z, -80, 80);

        drone.root.position.copy(pos);
        drone.root.rotation.set(0, mouse.current.yaw, 0);
        let headwindDrain = 0;
        if (w > 0 && vel.lengthSq() > 0.1) {
          const headwind = Math.max(0, -vel.clone().normalize().dot(windVec.clone().normalize()));
          headwindDrain = w * 0.18 * headwind;
        }
        battery = Math.max(0, battery - dt * (0.35 + vel.length() * 0.06 + headwindDrain));

        // Fast AABB pre-filter + triangle-accurate Raycaster only on nearby meshes
        if (pos.y > 0.5 && cityColliders.length > 0) {
          const nearbyMeshes: THREE.Mesh[] = [];
          for (const item of cityColliders) {
            if (item.box.distanceToPoint(pos) < 1.2) {
              nearbyMeshes.push(item.mesh);
            }
          }
          if (nearbyMeshes.length > 0) {
            raycaster.far = 0.55;
            for (const dir of collisionDirs) {
              raycaster.set(pos, dir);
              const hits = raycaster.intersectObjects(nearbyMeshes, false);
              if (hits.length > 0) {
                crashedRef.current = true;
                setCrashed(true);
                vel.multiplyScalar(0.2);
                vel.y = -2.5;
                setNotice('Столкновение со зданием! Нажмите «Перезапуск».');
                break;
              }
            }
          }
        }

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
        const distFromHome = Math.hypot(pos.x, pos.z);
        const noise = THREE.MathUtils.clamp((distFromHome - 45) / 40, 0, 1);
        setSignalNoise(noise);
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

  const updateStick = (
    e: React.TouchEvent<HTMLDivElement>,
    side: 'left' | 'right',
    isStart: boolean
  ) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.38;

    let touch: React.Touch | undefined;
    const targetId = side === 'left' ? leftStickTouchId.current : rightStickTouchId.current;
    if (isStart && targetId === null && e.changedTouches.length > 0) {
      touch = e.changedTouches[0];
      if (side === 'left') leftStickTouchId.current = touch.identifier;
      else rightStickTouchId.current = touch.identifier;
    } else if (targetId !== null) {
      touch = Array.from(e.touches).find((t) => t.identifier === targetId);
    }
    if (!touch) return;

    let dx = touch.clientX - cx;
    let dy = touch.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    const nx = dx / maxR;
    const ny = dy / maxR;

    if (side === 'left') {
      stickInput.current.moveX = nx;
      stickInput.current.moveY = ny;
      setLeftKnob({ x: dx, y: dy });
    } else {
      stickInput.current.yaw = nx;
      stickInput.current.alt = ny;
      setRightKnob({ x: dx, y: dy });
    }
  };

  const resetStick = (e: React.TouchEvent<HTMLDivElement>, side: 'left' | 'right') => {
    e.stopPropagation();
    if (side === 'left') {
      leftStickTouchId.current = null;
      stickInput.current.moveX = 0;
      stickInput.current.moveY = 0;
      setLeftKnob({ x: 0, y: 0 });
    } else {
      rightStickTouchId.current = null;
      stickInput.current.yaw = 0;
      stickInput.current.alt = 0;
      setRightKnob({ x: 0, y: 0 });
    }
  };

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
        <div
          style={{
            display: 'inline-flex',
            gap: '12px',
            padding: '6px 12px',
            alignItems: 'center',
            background: 'rgba(15, 23, 36, 0.84)',
            border: '1px solid rgba(122, 141, 166, 0.25)',
            borderRadius: '10px',
            backdropFilter: 'blur(10px)'
          }}
        >
          <div className="telemetry-item" style={{ minWidth: 'auto' }}>
            <span className="telemetry-label" style={{ fontSize: '0.62rem' }}>Высота</span>
            <span className="telemetry-val" style={{ fontSize: '0.82rem' }}>{telemetry.altitude} м</span>
          </div>
          <div className="telemetry-item" style={{ minWidth: 'auto' }}>
            <span className="telemetry-label" style={{ fontSize: '0.62rem' }}>Скорость</span>
            <span className="telemetry-val" style={{ fontSize: '0.82rem' }}>{telemetry.speed} м/с</span>
          </div>
          <div className="telemetry-item" style={{ minWidth: 'auto' }}>
            <span className="telemetry-label" style={{ fontSize: '0.62rem' }}>Заряд</span>
            <span className="telemetry-val" style={{ fontSize: '0.82rem' }}>{telemetry.battery}%</span>
          </div>
          <div className="telemetry-item" style={{ minWidth: 'auto' }}>
            <span className="telemetry-label" style={{ fontSize: '0.62rem' }}>Ворота</span>
            <span className="telemetry-val" style={{ fontSize: '0.82rem' }}>{progress}/8</span>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'flex-end'
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              gap: '2px',
              padding: '2px',
              alignItems: 'center',
              height: '26px',
              background: 'rgba(15, 23, 36, 0.84)',
              border: '1px solid rgba(122, 141, 166, 0.25)',
              borderRadius: '8px',
              backdropFilter: 'blur(10px)'
            }}
          >
            {(['day', 'evening', 'night'] as const).map((tod) => (
              <button
                key={tod}
                type="button"
                className={`hud-btn ${timeOfDay === tod ? 'primary' : ''}`}
                style={{ padding: '1px 5px', fontSize: '0.62rem', height: '20px', borderRadius: '5px' }}
                onClick={() => setTimeOfDay(tod)}
              >
                {tod === 'day' ? 'День' : tod === 'evening' ? 'Вечер' : 'Ночь'}
              </button>
            ))}
          </div>

          <div
            style={{
              display: 'inline-flex',
              gap: '8px',
              padding: '0 12px',
              alignItems: 'center',
              height: '38px',
              background: 'rgba(15, 23, 36, 0.84)',
              border: '1px solid rgba(122, 141, 166, 0.25)',
              borderRadius: '12px',
              backdropFilter: 'blur(10px)'
            }}
          >
            <span style={{ fontSize: '0.76rem', opacity: 0.9, whiteSpace: 'nowrap' }}>
              Ветер: <strong>{windSpeed}</strong> м/с
            </span>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={windSpeed}
              onChange={(e) => setWindSpeed(Number(e.target.value))}
              style={{ width: '76px', accentColor: '#f5a623', cursor: 'pointer' }}
            />
          </div>

          {!active ? (
            <button type="button" className="hud-btn primary" onClick={start}>
              <Target size={16} />
              Старт FPV
            </button>
          ) : (
            !isTouchDevice && (
              <button
                type="button"
                className={`hud-btn ${locked ? 'active-lock' : ''}`}
                onClick={toggleShiftLock}
              >
                {locked ? <Lock size={16} /> : <Unlock size={16} />}
                {locked ? 'Shift Lock: ВКЛ' : 'Shift Lock: ВЫКЛ'}
              </button>
            )
          )}
          <button type="button" className="hud-btn" onClick={reset} aria-label="Сбросить полёт">
            <RotateCcw size={16} />
            Сброс
          </button>
        </div>
      </div>

      {!mapLoaded && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(9, 14, 23, 0.82)',
            backdropFilter: 'blur(6px)',
            zIndex: 40
          }}
        >
          <div
            className="hud-panel"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              padding: '22px 28px',
              minWidth: '240px',
              textAlign: 'center'
            }}
          >
            <strong style={{ fontSize: '1rem' }}>Загрузка карты города…</strong>
            <div
              style={{
                width: '100%',
                height: '6px',
                borderRadius: '999px',
                background: 'rgba(122, 141, 166, 0.25)',
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  width: `${mapProgress}%`,
                  height: '100%',
                  background: '#f5a623',
                  transition: 'width 0.15s ease'
                }}
              />
            </div>
            <span style={{ fontSize: '0.82rem', opacity: 0.8 }}>{mapProgress}%</span>
          </div>
        </div>
      )}

      {active && signalNoise > 0.05 && (
        <div
          className="fpv-interference"
          style={{
            opacity: signalNoise >= 0.98 ? 1 : signalNoise * 0.85,
            backgroundColor: signalNoise >= 0.98 ? '#030508' : undefined
          }}
        >
          {signalNoise >= 0.98 ? (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'grid',
                placeItems: 'center',
                textAlign: 'center',
                padding: '20px'
              }}
            >
              <div className="fpv-signal-warn" style={{ position: 'static', transform: 'none', fontSize: '0.95rem', padding: '12px 18px' }}>
                ПОТЕРЯ ВИДЕОСИГНАЛА — ВЕРНИТЕСЬ БЛИЖЕ К СТАРТУ
              </div>
            </div>
          ) : (
            signalNoise > 0.35 && (
              <div className="fpv-signal-warn">
                СЛАБЫЙ СИГНАЛ ВИДЕО ({Math.round((1 - signalNoise) * 100)}%)
              </div>
            )
          )}
        </div>
      )}

      {active && !crashed && <div className="flight-crosshair" />}

      {crashed && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
            zIndex: 30
          }}
        >
          <div
            className="hud-panel"
            style={{
              pointerEvents: 'auto',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              padding: '20px 26px',
              textAlign: 'center',
              borderColor: 'rgba(239, 68, 68, 0.55)'
            }}
          >
            <strong style={{ fontSize: '1.1rem', color: '#f87171' }}>
              Столкновение! Дрон упал
            </strong>
            <span style={{ fontSize: '0.88rem', opacity: 0.85 }}>
              Перезапустите полёт, чтобы продолжить
            </span>
            <button type="button" className="hud-btn primary" onClick={reset}>
              <RotateCcw size={16} />
              Перезапуск
            </button>
          </div>
        </div>
      )}

      {active && isTouchDevice && (
        <div className="touch-controls">
          <div
            className="virtual-stick"
            onContextMenu={(e) => e.preventDefault()}
            onTouchStart={(e) => updateStick(e, 'left', true)}
            onTouchMove={(e) => updateStick(e, 'left', false)}
            onTouchEnd={(e) => resetStick(e, 'left')}
            onTouchCancel={(e) => resetStick(e, 'left')}
          >
            <span className="virtual-stick-label">Движение</span>
            <div
              className="virtual-stick-knob"
              style={{ transform: `translate(${leftKnob.x}px, ${leftKnob.y}px)` }}
            />
          </div>

          <div
            className="virtual-stick"
            onContextMenu={(e) => e.preventDefault()}
            onTouchStart={(e) => updateStick(e, 'right', true)}
            onTouchMove={(e) => updateStick(e, 'right', false)}
            onTouchEnd={(e) => resetStick(e, 'right')}
            onTouchCancel={(e) => resetStick(e, 'right')}
          >
            <span className="virtual-stick-label">Высота / Поворот</span>
            <div
              className="virtual-stick-knob"
              style={{ transform: `translate(${rightKnob.x}px, ${rightKnob.y}px)` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
