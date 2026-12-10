import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { assetUrl } from '../assetUrl';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SoundEngine } from '../core/SoundEngine';
import {
  AppTab,
  DronePartId,
  FaultScenario,
  InspectionView,
  QualityPreset,
  ResolvedQuality
} from '../types/uav';
import { DroneAssembly } from './DroneAssembly';

interface TrainerStageProps {
  tab: AppTab;
  quality: QualityPreset;
  inspectionView: InspectionView;
  explodeFactor: number;
  xrayMode: boolean;
  foldToggleSignal: number;
  selectedPart: DronePartId | null;
  removedParts: Set<DronePartId>;
  activeFault: { partId: DronePartId; visual: FaultScenario['faultVisual'] } | null;
  activeScenarioId: string;
  workbenchMotorTest: [number, number, number, number];
  testLaunchSignal: number;
  testLaunchWillFail: boolean;
  testLaunchResetSignal: number;
  sound: SoundEngine;
  onSelectPart: (id: DronePartId | null) => void;
  onTestLaunchFinish: (passed: boolean) => void;
  onModelLoaded: () => void;
}

export function resolveQualityPreset(preset: QualityPreset): ResolvedQuality {
  if (preset !== 'auto') return preset;
  if (typeof window === 'undefined') return 'high';
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (isTouch && (window.innerWidth < 900 || cores <= 4)) return 'low';
  if (isTouch) return 'medium';
  return 'high';
}

export const TrainerStage: React.FC<TrainerStageProps> = ({
  tab,
  quality,
  inspectionView,
  explodeFactor,
  xrayMode,
  foldToggleSignal,
  selectedPart,
  removedParts,
  activeFault,
  activeScenarioId,
  workbenchMotorTest,
  testLaunchSignal,
  testLaunchWillFail,
  testLaunchResetSignal,
  sound,
  onSelectPart,
  onTestLaunchFinish,
  onModelLoaded
}) => {
  const containerRef = useRef<HTMLDivElement>(null);

  const propsRef = useRef({
    tab,
    inspectionView,
    workbenchMotorTest,
    onSelectPart,
    onTestLaunchFinish
  });
  propsRef.current = {
    tab,
    inspectionView,
    workbenchMotorTest,
    onSelectPart,
    onTestLaunchFinish
  };

  const droneRef = useRef<DroneAssembly | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const focusAnimRef = useRef<{
    active: boolean;
    elapsed: number;
    partId: DronePartId | null;
    resetToOverview: boolean;
  }>({ active: false, elapsed: 0, partId: null, resetToOverview: false });
  const inspectionAnimRef = useRef<{
    active: boolean;
    elapsed: number;
    from: THREE.Vector3;
    to: THREE.Vector3;
    target: THREE.Vector3;
  }>({
    active: false,
    elapsed: 0,
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
    target: new THREE.Vector3()
  });

  const testLaunchSimRef = useRef<{
    active: boolean;
    crashedOnFloor: boolean;
    elapsed: number;
    willFail: boolean;
    visual: FaultScenario['faultVisual'] | null;
    scenarioId: string;
    reported: boolean;
  }>({
    active: false,
    crashedOnFloor: false,
    elapsed: 0,
    willFail: false,
    visual: null,
    scenarioId: '',
    reported: false
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const resolvedQ = resolveQualityPreset(quality);
    const renderer = new THREE.WebGLRenderer({
      antialias: resolvedQ !== 'low',
      powerPreference: 'high-performance'
    });
    const maxDpr = resolvedQ === 'high' ? 2 : resolvedQ === 'medium' ? 1.5 : 1.1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = resolvedQ !== 'low';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090e17);
    scene.fog = new THREE.FogExp2(0x090e17, 0.025);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const studioEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = studioEnv;
    scene.environmentIntensity = 0.72;

    const camera = new THREE.PerspectiveCamera(
      52,
      container.clientWidth / container.clientHeight,
      0.08,
      100
    );
    camera.position.set(1.25, 0.88, 1.35);
    cameraRef.current = camera;

    let composer: EffectComposer | null = null;
    if (resolvedQ === 'high') {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(container.clientWidth, container.clientHeight),
        0.22,
        0.35,
        1.15
      );
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.16;
    controls.maxDistance = 6.5;
    controls.target.set(0, 0, 0);
    controls.addEventListener('start', () => {
      focusAnimRef.current.active = false;
      inspectionAnimRef.current.active = false;
    });
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.05);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 2.1);
    sun.position.set(6, 10, 5);
    sun.castShadow = resolvedQ !== 'low';
    sun.shadow.mapSize.set(resolvedQ === 'high' ? 2048 : 1024, resolvedQ === 'high' ? 2048 : 1024);
    scene.add(sun);

    // Engineering workbench pedestal
    const wbGroup = new THREE.Group();
    const wbFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 2.35, 0.08, 48),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, metalness: 0.4 })
    );
    wbFloor.position.y = -0.32;
    wbFloor.receiveShadow = true;
    const grid = new THREE.GridHelper(3.8, 20, 0x38bdf8, 0x1e293b);
    grid.position.y = -0.275;
    wbGroup.add(wbFloor, grid);
    scene.add(wbGroup);

    const drone = new DroneAssembly();
    scene.add(drone.root);
    droneRef.current = drone;
    drone.loadModel(assetUrl('models/drone.glb')).then(() => {
      onModelLoaded();
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const updatePointer = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerMove = (ev: PointerEvent) => {
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(drone.getRaycastTargets(), true);
      const partId = hits.length > 0 ? drone.getPartIdFromObject(hits[0].object) : null;
      drone.setHoveredPart(partId);
      renderer.domElement.style.cursor = partId ? 'pointer' : 'grab';
    };

    const onPointerDown = (ev: PointerEvent) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerUp = (ev: PointerEvent) => {
      const moved = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
      if (moved > 6) return;
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(drone.getRaycastTargets(), true);
      const partId = hits.length > 0 ? drone.getPartIdFromObject(hits[0].object) : null;
      propsRef.current.onSelectPart(partId);
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
      composer?.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);

    let lastTime = performance.now();
    let rafId = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const cur = propsRef.current;

      const fa = focusAnimRef.current;
      const inspection = inspectionAnimRef.current;
      if (inspection.active) {
        inspection.elapsed = Math.min(1, inspection.elapsed + dt * 2.8);
        const t = inspection.elapsed * inspection.elapsed * (3 - 2 * inspection.elapsed);
        camera.position.lerpVectors(inspection.from, inspection.to, t);
        controls.target.lerp(inspection.target, Math.min(1, dt * 5));
        if (inspection.elapsed >= 1) inspection.active = false;
      }
      if (fa.active) {
        fa.elapsed += dt;
        if (fa.partId) {
          const focus = drone.getPartWorldFocus(fa.partId);
          if (focus) {
            controls.target.lerp(focus.center, Math.min(1, dt * 7.5));
            const zoomDist = Math.max(0.28, focus.radius * 3.1);
            const dir = camera.position.clone().sub(controls.target);
            if (dir.lengthSq() < 0.0001) dir.set(0.6, 0.45, 0.8);
            dir.normalize();
            const desired = focus.center.clone().addScaledVector(dir, zoomDist);
            camera.position.lerp(desired, Math.min(1, dt * 6.5));
          }
        } else if (fa.resetToOverview) {
          const overviewTarget = new THREE.Vector3(0, 0, 0);
          const overviewPos = new THREE.Vector3(1.25, 0.88, 1.35);
          controls.target.lerp(overviewTarget, Math.min(1, dt * 6.5));
          camera.position.lerp(overviewPos, Math.min(1, dt * 5.5));
        }
        if (fa.elapsed > 0.85) {
          fa.active = false;
        }
      }

      controls.update();

      const sim = testLaunchSimRef.current;
      if (cur.tab === 'diagnostics' && (sim.active || sim.crashedOnFloor)) {
        if (sim.active) {
          sim.elapsed += dt;
          const t = sim.elapsed;

          if (!sim.willFail) {
            const hoverY =
              t < 0.7
                ? (t / 0.7) * 0.42
                : t < 2.2
                  ? 0.42 + Math.sin(t * 4) * 0.015
                  : Math.max(0, 0.42 * (1 - (t - 2.2) / 0.6));
            drone.root.position.set(0, hoverY, 0);
            drone.root.rotation.set(0, Math.sin(t * 1.5) * 0.04, 0);
            const rpms: [number, number, number, number] = t < 2.7 ? [88, 88, 88, 88] : [0, 0, 0, 0];
            sound.updateMotors(t < 2.7, t < 2.7 ? 88 : 0);
            drone.update(dt, rpms);
            if (t >= 2.8 && !sim.reported) {
              sim.reported = true;
              sim.active = false;
              drone.root.position.set(0, 0, 0);
              drone.root.rotation.set(0, 0, 0);
              cur.onTestLaunchFinish(true);
            }
          } else {
            if (t < 0.5) {
              const j = Math.sin(t * 45) * 0.02;
              drone.root.position.set(j, (t / 0.5) * 0.14, 0);
              drone.root.rotation.set(0, 0, j * 2);
              sound.updateMotors(true, 65);
              drone.update(dt, cur.workbenchMotorTest);
            } else if (t < 1.35) {
              const p = (t - 0.5) / 0.85;
              const arcY = Math.sin(p * Math.PI) * 0.42 - p * 0.18;
              if (sim.scenarioId === 'fc_gyro_fault') {
                drone.root.position.set(-p * 0.68, Math.max(-0.18, arcY), p * 0.14);
                drone.root.rotation.set(p * 0.25, p * 0.35, p * 1.15);
              } else if (sim.visual === 'skewed') {
                drone.root.position.set(p * 0.18, Math.max(-0.18, arcY), p * 0.12);
                drone.root.rotation.set(p * 1.1, p * 0.8, p * 3.15);
              } else if (sim.visual === 'burnt' || sim.visual === 'jammed') {
                drone.root.position.set(p * 0.18, Math.max(-0.18, arcY), p * 0.12);
                drone.root.rotation.set(p * 0.5, p * 1.4, p * 0.95);
              } else {
                drone.root.position.set(p * 0.18, Math.max(-0.18, arcY), p * 0.12);
                drone.root.rotation.set(Math.sin(t * 38) * 0.25, p * 1.8, Math.cos(t * 35) * 0.28);
              }
              sound.updateMotors(true, 80);
              drone.update(dt, cur.workbenchMotorTest);
            } else {
              if (!sim.reported) {
                sim.reported = true;
                sim.active = false;
                sim.crashedOnFloor = true;
                sound.updateMotors(false, 0);
                sound.playCrash();
                cur.onTestLaunchFinish(false);
              }
              if (sim.scenarioId === 'fc_gyro_fault') {
                drone.root.position.set(-0.68, -0.18, 0.14);
                drone.root.rotation.set(0.25, 0.35, 1.15);
              } else {
                drone.root.position.set(0.18, -0.18, 0.12);
                drone.root.rotation.set(
                  sim.visual === 'skewed' ? 0.35 : 0.22,
                  0.6,
                  sim.visual === 'skewed' ? 3.05 : 0.65
                );
              }
              drone.update(dt, [0, 0, 0, 0]);
            }
          }
        } else {
          sound.updateMotors(false, 0);
          if (sim.scenarioId === 'fc_gyro_fault') {
            drone.root.position.set(-0.68, -0.18, 0.14);
            drone.root.rotation.set(0.25, 0.35, 1.15);
          } else {
            drone.root.position.set(0.18, -0.18, 0.12);
            drone.root.rotation.set(
              sim.visual === 'skewed' ? 0.35 : 0.22,
              0.6,
              sim.visual === 'skewed' ? 3.05 : 0.65
            );
          }
          drone.update(dt, [0, 0, 0, 0]);
        }
      } else {
        sound.updateMotors(false, 0);
        drone.root.position.set(0, 0, 0);
        drone.root.rotation.set(0, 0, 0);
        const testRpms =
          cur.tab === 'diagnostics'
            ? cur.workbenchMotorTest
            : ([0, 0, 0, 0] as [number, number, number, number]);
        drone.update(dt, testRpms);
      }

      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      composer?.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [quality]);

  useEffect(() => {
    droneRef.current?.setFlightAppearance(false);
    if (tab === 'diagnostics' || tab === 'preflight') {
      droneRef.current?.setUnfoldedPose();
    }
    if (controlsRef.current && cameraRef.current) {
      controlsRef.current.target.set(0, 0, 0);
      cameraRef.current.position.set(1.25, 0.88, 1.35);
      controlsRef.current.update();
    }
  }, [tab]);

  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const views: Record<InspectionView, [number, number, number, number, number, number]> = {
      iso: [1.25, 0.88, 1.35, 0, 0, 0],
      front: [0, 0.35, -1.35, 0, 0, 0],
      rear: [0, 0.35, 1.35, 0, 0, 0],
      left: [-1.35, 0.35, 0, 0, 0, 0],
      right: [1.35, 0.35, 0, 0, 0, 0],
      top: [0, 1.7, 0.02, 0, 0, 0],
      camera: [0.42, 0.12, -0.55, 0, -0.06, -0.18]
    };
    const [x, y, z, tx, ty, tz] = views[inspectionView];
    const anim = inspectionAnimRef.current;
    anim.from.copy(camera.position);
    anim.to.set(x, y, z);
    anim.target.set(tx, ty, tz);
    anim.elapsed = 0;
    anim.active = true;
    focusAnimRef.current.active = false;
  }, [inspectionView, tab]);

  useEffect(() => {
    droneRef.current?.setExplodeTarget(explodeFactor);
  }, [explodeFactor]);

  useEffect(() => {
    droneRef.current?.setXrayMode(xrayMode);
  }, [xrayMode]);

  useEffect(() => {
    droneRef.current?.setSelectedPart(selectedPart);
    focusAnimRef.current = {
      active: true,
      elapsed: 0,
      partId: selectedPart,
      resetToOverview: selectedPart === null
    };
  }, [selectedPart, tab]);

  useEffect(() => {
    if (foldToggleSignal > 0) {
      droneRef.current?.toggleFoldAnimation();
    }
  }, [foldToggleSignal]);

  useEffect(() => {
    if (testLaunchSignal > 0) {
      droneRef.current?.snapAssembled();
      sound.playArmSequence();
      testLaunchSimRef.current = {
        active: true,
        crashedOnFloor: false,
        elapsed: 0,
        willFail: testLaunchWillFail,
        visual: activeFault?.visual ?? null,
        scenarioId: activeScenarioId,
        reported: false
      };
    }
  }, [testLaunchSignal]);

  useEffect(() => {
    testLaunchSimRef.current = {
      active: false,
      crashedOnFloor: false,
      elapsed: 0,
      willFail: false,
      visual: null,
      scenarioId: '',
      reported: false
    };
  }, [testLaunchResetSignal, tab]);

  useEffect(() => {
    droneRef.current?.setRemovedParts(removedParts);
  }, [removedParts]);

  useEffect(() => {
    droneRef.current?.setActiveFault(activeFault);
  }, [activeFault]);

  return (
    <div
      ref={containerRef}
      className="stage-canvas"
      onContextMenu={(e) => e.preventDefault()}
    />
  );
};
