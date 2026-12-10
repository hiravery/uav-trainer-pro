import * as THREE from 'three';
import { assetUrl } from '../assetUrl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRONE_PARTS_CATALOG } from '../data/partsCatalog';
import { DronePartId, FaultScenario } from '../types/uav';
import { createDronePartTextures, DronePartTextures } from './DroneTextures';

interface PartRecord {
  id: DronePartId;
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  baseScale: THREE.Vector3;
  meshes: THREE.Mesh[];
  explodeDir: THREE.Vector3;
  localExplodeDir: THREE.Vector3;
  detachProgress: number;
}

export class DroneAssembly {
  public readonly root = new THREE.Group();
  private readonly glbWrapper = new THREE.Group();
  private readonly internalsGroup = new THREE.Group();
  private readonly faultIndicatorGroup = new THREE.Group();
  private readonly parts = new Map<DronePartId, PartRecord>();
  private readonly meshToPartId = new Map<THREE.Object3D, DronePartId>();
  private readonly propNodes: {
    id: DronePartId;
    obj: THREE.Object3D;
    dir: number;
    spinAxis: 'y' | 'z';
    angle: number;
    blurDisc: THREE.Mesh;
  }[] = [];
  private readonly ledMeshes: THREE.Mesh[] = [];
  private readonly partTextures: DronePartTextures;

  private mixer: THREE.AnimationMixer | null = null;
  private sceneAction: THREE.AnimationAction | null = null;
  private animClipDuration = 0;
  private isFolded = false;
  private foldAnimTime = 0.85;
  private targetFoldTime = 0.85;

  private loaded = false;
  private explodeFactor = 0;
  private targetExplodeFactor = 0;
  private xrayMode = false;
  private isFlightMode = false;
  private selectedPart: DronePartId | null = null;
  private hoveredPart: DronePartId | null = null;
  private removedParts = new Set<DronePartId>();
  private activeFault: { partId: DronePartId; visual: FaultScenario['faultVisual'] } | null = null;
  private animTime = 0;
  private faultGlowMesh: THREE.Mesh | null = null;
  private faultSmokePuffs: { mesh: THREE.Mesh; phase: number; origin: THREE.Vector3 }[] = [];

  constructor() {
    this.partTextures = createDronePartTextures();
    this.root.add(this.glbWrapper);
    this.root.add(this.internalsGroup);
    this.root.add(this.faultIndicatorGroup);
    this.buildDetailedInternalModules();
    this.buildNavigationLeds();
  }

  public async loadModel(url = assetUrl('models/drone.glb')): Promise<void> {
    if (this.loaded) return;
    const loader = new GLTFLoader();
    try {
      const gltf = await loader.loadAsync(url);
      const scene = gltf.scene;

      // Evaluate Sketchfab's built-in unfolding animation at the unfolded ground pose (t = 0.85s)
      if (gltf.animations && gltf.animations.length > 0) {
        const clip = gltf.animations[0];
        this.animClipDuration = clip.duration;
        this.mixer = new THREE.AnimationMixer(scene);
        this.sceneAction = this.mixer.clipAction(clip);
        this.sceneAction.play();
        this.foldAnimTime = Math.min(0.85, clip.duration);
        this.targetFoldTime = this.foldAnimTime;
        this.mixer.setTime(this.foldAnimTime);
      }

      // Normalize drone.glb to ~1.18m span centered at (0,0,0)
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene);
      const size = box.getSize(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const normScale = 1.18 / maxDim;
      scene.scale.setScalar(normScale);

      scene.updateMatrixWorld(true);
      const box2 = new THREE.Box3().setFromObject(scene);
      const center = box2.getCenter(new THREE.Vector3());
      scene.position.sub(center);
      scene.updateMatrixWorld(true);

      this.glbWrapper.add(scene);
      this.mapExternalGlbNodes(scene);
      this.loaded = true;
    } catch (err) {
      console.warn('Could not load drone.glb, building fallback chassis:', err);
      this.buildFallbackExternalChassis();
      this.loaded = true;
    }
  }

  public toggleFoldAnimation(): boolean {
    this.isFolded = !this.isFolded;
    this.targetFoldTime = this.isFolded ? 0.04 : Math.min(0.85, this.animClipDuration || 0.85);
    return this.isFolded;
  }

  public setUnfoldedPose(): void {
    this.isFolded = false;
    this.targetFoldTime = Math.min(0.85, this.animClipDuration || 0.85);
    this.foldAnimTime = this.targetFoldTime;
    if (this.mixer) {
      this.mixer.setTime(this.foldAnimTime);
    }
  }

  public snapAssembled(): void {
    this.setUnfoldedPose();
    this.targetExplodeFactor = 0;
    this.explodeFactor = 0;
    this.selectedPart = null;
    this.hoveredPart = null;
    this.xrayMode = false;
    for (const rec of this.parts.values()) {
      rec.detachProgress = 0;
      rec.object.position.copy(rec.basePos);
      rec.object.scale.copy(rec.baseScale);
      if (!this.activeFault || this.activeFault.partId !== rec.id) {
        rec.object.rotation.copy(rec.baseRot);
      }
    }
    this.refreshVisualMaterials();
  }

  private mapExternalGlbNodes(scene: THREE.Object3D): void {
    const candidates: { node: THREE.Object3D; mesh: THREE.Mesh; center: THREE.Vector3; tris: number }[] = [];

    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m.clone());
        } else if (mesh.material) {
          mesh.material = mesh.material.clone();
        }
        const b = new THREE.Box3().setFromObject(mesh);
        const c = b.getCenter(new THREE.Vector3());
        const tris = mesh.geometry.index
          ? mesh.geometry.index.count / 3
          : (mesh.geometry.attributes.position?.count ?? 0) / 3;
        const targetNode = mesh.parent && mesh.parent.children.length === 1 ? mesh.parent : mesh;
        candidates.push({ node: targetNode, mesh, center: c, tris });
      }
    });

    candidates.sort((a, b) => b.tris - a.tris);
    const body = candidates[0];
    if (body) {
      this.registerPart('shell_top', body.node, [body.mesh]);
    }

    const rest = candidates.slice(1);
    const arms = rest.filter((c) => c.tris > 900);
    const props = rest.filter((c) => c.tris <= 900);

    const assignQuadrant = (items: typeof candidates, prefix: 'arm' | 'prop'): void => {
      for (const item of items) {
        const isLeft = item.center.x < 0;
        const isFront = item.center.z < 0;
        let id: DronePartId;
        if (isFront && isLeft) id = `${prefix}_fl` as DronePartId;
        else if (isFront && !isLeft) id = `${prefix}_fr` as DronePartId;
        else if (!isFront && isLeft) id = `${prefix}_rl` as DronePartId;
        else id = `${prefix}_rr` as DronePartId;

        if (this.parts.has(id)) {
          const all: DronePartId[] = [
            `${prefix}_fl` as DronePartId,
            `${prefix}_fr` as DronePartId,
            `${prefix}_rl` as DronePartId,
            `${prefix}_rr` as DronePartId
          ];
          const free = all.find((k) => !this.parts.has(k));
          if (free) id = free;
        }

        this.registerPart(id, item.node, [item.mesh]);
        if (prefix === 'prop') {
          const dir = id === 'prop_fl' || id === 'prop_rr' ? 1 : -1;
          const blurDisc = this.createPropBlurDisc();
          item.node.add(blurDisc);
          this.propNodes.push({ id, obj: item.node, dir, spinAxis: 'z', angle: 0, blurDisc });
        }
      }
    };

    assignQuadrant(arms, 'arm');
    assignQuadrant(props, 'prop');
  }

  private buildFallbackExternalChassis(): void {
    const carbonMat = new THREE.MeshStandardMaterial({
      map: this.partTextures.carbon,
      roughness: 0.4,
      metalness: 0.5
    });
    const shell = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.42), carbonMat.clone());
    shell.position.y = 0.02;
    this.glbWrapper.add(shell);
    this.registerPart('shell_top', shell, [shell]);

    const coords: [DronePartId, DronePartId, number, number, number][] = [
      ['arm_fl', 'prop_fl', -0.26, -0.26, 1],
      ['arm_fr', 'prop_fr', 0.26, -0.26, -1],
      ['arm_rl', 'prop_rl', -0.26, 0.26, -1],
      ['arm_rr', 'prop_rr', 0.26, 0.26, 1]
    ];
    for (const [armId, propId, x, z, dir] of coords) {
      const armGroup = new THREE.Group();
      const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 0.055), carbonMat.clone());
      armMesh.position.set(x * 0.5, 0, z * 0.5);
      armMesh.rotation.y = Math.atan2(x, z);
      const motorBell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 0.045, 16),
        new THREE.MeshStandardMaterial({ color: 0x3b4859, metalness: 0.85, roughness: 0.25 })
      );
      motorBell.position.set(x, 0.025, z);
      const copperStator = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.036, 0.024, 16),
        new THREE.MeshStandardMaterial({ map: this.partTextures.copperCoil, metalness: 0.7, roughness: 0.35 })
      );
      copperStator.position.set(x, 0.022, z);
      armGroup.add(armMesh, copperStator, motorBell);
      this.glbWrapper.add(armGroup);
      this.registerPart(armId, armGroup, [armMesh, motorBell, copperStator]);

      const propGroup = new THREE.Group();
      propGroup.position.set(x, 0.055, z);
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 0.006, 0.028),
        new THREE.MeshStandardMaterial({ color: 0x11161f, roughness: 0.35 })
      );
      propGroup.add(blade);
      this.glbWrapper.add(propGroup);
      this.registerPart(propId, propGroup, [blade]);
      const blurDisc = this.createPropBlurDisc(0.13);
      blurDisc.rotation.x = Math.PI / 2;
      propGroup.add(blurDisc);
      this.propNodes.push({ id: propId, obj: propGroup, dir, spinAxis: 'y', angle: 0, blurDisc });
    }
  }

  private createPropBlurDisc(radius = 12.2): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    grad.addColorStop(0, 'rgba(30, 41, 59, 0.05)');
    grad.addColorStop(0.55, 'rgba(71, 85, 105, 0.35)');
    grad.addColorStop(0.88, 'rgba(148, 163, 184, 0.45)');
    grad.addColorStop(1, 'rgba(148, 163, 184, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(64, 64, 62, 0, Math.PI * 2);
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);

    const geo = new THREE.CircleGeometry(radius, 28);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const disc = new THREE.Mesh(geo, mat);
    disc.position.z = -1.2;
    disc.visible = false;
    return disc;
  }

  private buildDetailedInternalModules(): void {
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf5c451, metalness: 0.92, roughness: 0.18 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.85, roughness: 0.25 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, metalness: 0.9, roughness: 0.2 });
    const siliconeRed = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 });
    const siliconeBlk = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.55 });

    // 1. 4-in-1 ESC 45A (black PCB texture, 24 MOSFET packages, copper busbars, Low-ESR capacitor, XT60 leads)
    const escGroup = new THREE.Group();
    escGroup.position.set(0, -0.026, 0);
    const escBoard = new THREE.Mesh(
      new THREE.BoxGeometry(0.118, 0.011, 0.118),
      new THREE.MeshStandardMaterial({ map: this.partTextures.pcbEsc, roughness: 0.4, metalness: 0.35 })
    );
    escGroup.add(escBoard);

    // 4 banks × 3 MOSFETs + 4 corner brass hex standoffs
    const mosfetMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.28, metalness: 0.55 });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const cx = Math.cos(a) * 0.036;
      const cz = Math.sin(a) * 0.036;
      for (let k = -1; k <= 1; k++) {
        const fet = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.005, 0.011), mosfetMat.clone());
        fet.position.set(cx + k * 0.013, 0.008, cz);
        escGroup.add(fet);
      }
      // Brass standoff
      const standoff = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.032, 6), brassMat);
      standoff.position.set(Math.cos(a) * 0.056, 0.014, Math.sin(a) * 0.056);
      escGroup.add(standoff);
    }
    // Current sensor shunt + Low-ESR Capacitor + XT60 pigtail
    const shunt = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.007, 0.014), goldMat);
    shunt.position.set(0, 0.008, 0.026);
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.013, 0.038, 16),
      new THREE.MeshStandardMaterial({ color: 0x1e3a8a, metalness: 0.4, roughness: 0.3 })
    );
    cap.rotation.x = Math.PI / 2;
    cap.position.set(-0.02, 0.008, 0.078);
    const capStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.0133, 0.0133, 0.008, 16), goldMat);
    capStripe.rotation.x = Math.PI / 2;
    capStripe.position.set(-0.02, 0.008, 0.068);
    escGroup.add(shunt, cap, capStripe);
    this.internalsGroup.add(escGroup);
    this.registerPart('esc_4in1', escGroup, this.collectMeshes(escGroup));

    // 2. Flight Controller (F722 PCB texture, STM32 MCU, ICM42688 gyro, barometer, USB-C, microSD, M3 screws)
    const fcGroup = new THREE.Group();
    fcGroup.position.set(0, 0.008, 0);
    const fcBoard = new THREE.Mesh(
      new THREE.BoxGeometry(0.112, 0.01, 0.112),
      new THREE.MeshStandardMaterial({ map: this.partTextures.pcbFc, roughness: 0.35, metalness: 0.3 })
    );
    const mcu = new THREE.Mesh(
      new THREE.BoxGeometry(0.032, 0.007, 0.032),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.5 })
    );
    mcu.position.set(0, 0.008, 0.004);
    const usbC = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.01, 0.018), steelMat);
    usbC.position.set(0.048, 0.008, 0);
    const sdSlot = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.007, 0.026), steelMat);
    sdSlot.position.set(-0.036, 0.007, 0.026);
    const baro = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.006, 0.012), steelMat);
    baro.position.set(0.028, 0.007, -0.028);
    const gyro = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.006, 0.014),
      new THREE.MeshStandardMaterial({ color: 0x7c3aed, metalness: 0.5, roughness: 0.3 })
    );
    gyro.position.set(-0.026, 0.007, -0.026);
    const inductor = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.009, 0.016),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.6 })
    );
    inductor.position.set(0.03, 0.008, 0.03);
    fcGroup.add(fcBoard, mcu, usbC, sdSlot, baro, gyro, inductor);

    // 4 silicone gummies + M3 stainless steel screws
    for (const [sx, sz] of [[-0.043, -0.043], [0.043, -0.043], [-0.043, 0.043], [0.043, 0.043]]) {
      const gummy = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.007, 0.014, 10),
        new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.7 })
      );
      gummy.position.set(sx, 0, sz);
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.006, 8), steelMat);
      screw.position.set(sx, 0.01, sz);
      fcGroup.add(gummy, screw);
    }
    this.internalsGroup.add(fcGroup);
    this.registerPart('flight_controller', fcGroup, this.collectMeshes(fcGroup));

    // 3. LiPo 4S Battery Pack (4 stacked cell pouches + technical label + carbon armor plate + strap + XT60 + JST-XH balance)
    const batGroup = new THREE.Group();
    batGroup.position.set(0, 0.064, 0.032);
    const cellMat = new THREE.MeshStandardMaterial({
      map: this.partTextures.lipoLabel,
      roughness: 0.32,
      metalness: 0.25
    });
    const batCore = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.058, 0.185), cellMat);
    const topArmor = new THREE.Mesh(
      new THREE.BoxGeometry(0.10, 0.005, 0.186),
      new THREE.MeshStandardMaterial({
        map: this.partTextures.carbon,
        normalMap: this.partTextures.carbonNormal,
        roughnessMap: this.partTextures.carbonRoughness,
        roughness: 0.45,
        metalness: 0.35
      })
    );
    topArmor.position.y = 0.031;
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.106, 0.066, 0.032),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 })
    );
    // XT60 yellow housing + twin 12AWG silicone leads + gold bullet pins
    const xt60 = new THREE.Mesh(
      new THREE.BoxGeometry(0.026, 0.016, 0.03),
      new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35 })
    );
    xt60.position.set(0.03, -0.018, 0.115);
    const pin1 = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.012, 8), goldMat);
    pin1.rotation.x = Math.PI / 2;
    pin1.position.set(0.025, -0.018, 0.132);
    const pin2 = pin1.clone();
    pin2.position.x = 0.035;
    const wireRed = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.04, 8), siliconeRed);
    wireRed.rotation.x = Math.PI / 2;
    wireRed.position.set(0.025, -0.018, 0.095);
    const wireBlk = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.04, 8), siliconeBlk);
    wireBlk.rotation.x = Math.PI / 2;
    wireBlk.position.set(0.035, -0.018, 0.095);
    // Balance JST-XH white plug
    const balPlug = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.008, 0.014),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
    );
    balPlug.position.set(-0.028, -0.018, 0.102);

    batGroup.add(batCore, topArmor, strap, xt60, pin1, pin2, wireRed, wireBlk, balPlug);
    this.internalsGroup.add(batGroup);
    this.registerPart('battery_lipo', batGroup, this.collectMeshes(batGroup));

    // 4. GPS M10 + Compass Module (CNC housing, ceramic patch, aluminum mast, 4-wire I2C cable)
    const gpsGroup = new THREE.Group();
    gpsGroup.position.set(0, 0.062, -0.108);
    const gpsMast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.008, 0.032, 10),
      new THREE.MeshStandardMaterial({
        map: this.partTextures.carbon,
        normalMap: this.partTextures.carbonNormal,
        roughness: 0.4
      })
    );
    gpsMast.position.y = -0.018;
    const gpsShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.04, 0.016, 20),
      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.35, metalness: 0.45 })
    );
    const gpsPatch = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.006, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xf5f5f4, roughness: 0.25 })
    );
    gpsPatch.position.y = 0.01;
    const gpsFeedPin = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.008, 8), goldMat);
    gpsFeedPin.position.set(0.006, 0.012, 0.006);
    gpsGroup.add(gpsMast, gpsShell, gpsPatch, gpsFeedPin);
    this.internalsGroup.add(gpsGroup);
    this.registerPart('gps_module', gpsGroup, this.collectMeshes(gpsGroup));

    // 5. 2-Axis Optical Gimbal & Camera (CNC yoke, brushless gimbal motor, multi-element glass + lens hood + dampener balls)
    const camGroup = new THREE.Group();
    camGroup.position.set(0, -0.016, -0.188);
    const gimbalPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.064, 0.006, 0.044),
      new THREE.MeshStandardMaterial({
        map: this.partTextures.carbon,
        normalMap: this.partTextures.carbonNormal,
        roughness: 0.35
      })
    );
    gimbalPlate.position.y = 0.034;
    const yokeArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.056, 0.048, 0.01),
      new THREE.MeshStandardMaterial({ color: 0x3f3f46, metalness: 0.75, roughness: 0.3 })
    );
    yokeArm.position.set(0, 0.008, 0.018);
    const camBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.042, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.6, roughness: 0.3 })
    );
    const lensRing1 = new THREE.Mesh(
      new THREE.CylinderGeometry(0.019, 0.021, 0.02, 20),
      new THREE.MeshStandardMaterial({ color: 0x09090b, metalness: 0.85, roughness: 0.2 })
    );
    lensRing1.rotation.x = Math.PI / 2;
    lensRing1.position.z = -0.022;
    const lensAccent = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0022, 8, 24), goldMat);
    lensAccent.position.z = -0.031;
    const glass = new THREE.Mesh(
      new THREE.SphereGeometry(0.015, 16, 12),
      new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        metalness: 0.95,
        roughness: 0.04,
        emissive: 0x0369a1,
        emissiveIntensity: 0.45
      })
    );
    glass.position.z = -0.029;
    camGroup.add(gimbalPlate, yokeArm, camBody, lensRing1, lensAccent, glass);
    this.internalsGroup.add(camGroup);
    this.registerPart('camera_gimbal', camGroup, this.collectMeshes(camGroup));

    // 6. ELRS 2.4 GHz Receiver (purple PCB, TCXO shield, U.FL gold connector, T-dipole antenna)
    const rxGroup = new THREE.Group();
    rxGroup.position.set(-0.048, 0.025, 0.095);
    const rxBoard = new THREE.Mesh(
      new THREE.BoxGeometry(0.028, 0.006, 0.038),
      new THREE.MeshStandardMaterial({ color: 0x581c87, roughness: 0.35, metalness: 0.35 })
    );
    const rxShield = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.005, 0.016), steelMat);
    rxShield.position.set(0, 0.005, -0.005);
    const ufl = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.004, 10), goldMat);
    ufl.position.set(0, 0.004, 0.014);
    const antStem = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.035, 8), siliconeBlk);
    antStem.rotation.x = Math.PI / 2;
    antStem.position.set(0, 0.01, 0.03);
    const antennaArm = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, 0.115, 10), siliconeBlk);
    antennaArm.rotation.z = Math.PI / 2;
    antennaArm.position.set(0, 0.012, 0.048);
    rxGroup.add(rxBoard, rxShield, ufl, antStem, antennaArm);
    this.internalsGroup.add(rxGroup);
    this.registerPart('rx_elrs', rxGroup, this.collectMeshes(rxGroup));

    // 7. VTX 5.8 GHz Transmitter (CNC finned heatsink, MMCX pigtail, lollipop omni antenna)
    const vtxGroup = new THREE.Group();
    vtxGroup.position.set(0.048, 0.025, 0.095);
    const vtxBase = new THREE.Mesh(
      new THREE.BoxGeometry(0.038, 0.008, 0.044),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4 })
    );
    vtxGroup.add(vtxBase);
    const sinkMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.88, roughness: 0.22 });
    for (let f = -2; f <= 2; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.012, 0.042), sinkMat);
      fin.position.set(f * 0.007, 0.008, 0);
      vtxGroup.add(fin);
    }
    const mmcx = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.008, 10), goldMat);
    mmcx.position.set(0, 0.01, 0.016);
    const vtxStalk = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.055, 8), siliconeBlk);
    vtxStalk.position.set(0, 0.038, 0.016);
    const vtxCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 14, 12),
      new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.3 })
    );
    vtxCap.position.set(0, 0.068, 0.016);
    vtxGroup.add(mmcx, vtxStalk, vtxCap);
    this.internalsGroup.add(vtxGroup);
    this.registerPart('vtx_module', vtxGroup, this.collectMeshes(vtxGroup));
  }

  private buildNavigationLeds(): void {
    const positions: [number, number, number, number][] = [
      [-0.24, -0.02, -0.24, 0x22c55e],
      [0.24, -0.02, -0.24, 0x22c55e],
      [-0.24, -0.02, 0.24, 0xef4444],
      [0.24, -0.02, 0.24, 0xef4444]
    ];
    for (const [x, y, z, color] of positions) {
      const led = new THREE.Mesh(
        new THREE.SphereGeometry(0.016, 10, 8),
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 1.8
        })
      );
      led.position.set(x, y, z);
      this.root.add(led);
      this.ledMeshes.push(led);
    }

    // Subtle belly light so the drone stays crisp at night
    const bellyLight = new THREE.PointLight(0x38bdf8, 0.45, 3.5);
    bellyLight.position.set(0, 0.15, 0);
    this.root.add(bellyLight);
  }

  private collectMeshes(group: THREE.Object3D): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        out.push(m);
      }
    });
    return out;
  }

  private registerPart(id: DronePartId, obj: THREE.Object3D, meshes: THREE.Mesh[]): void {
    const spec = DRONE_PARTS_CATALOG[id];
    const explodeVec = new THREE.Vector3(...(spec?.explodeOffset ?? [0, 0.5, 0]));

    obj.updateMatrixWorld(true);
    const parentWorldQuat = new THREE.Quaternion();
    const parentWorldScale = new THREE.Vector3(1, 1, 1);
    if (obj.parent) {
      obj.parent.getWorldQuaternion(parentWorldQuat);
      obj.parent.getWorldScale(parentWorldScale);
    }
    const localExplodeDir = explodeVec
      .clone()
      .applyQuaternion(parentWorldQuat.invert())
      .divide(
        new THREE.Vector3(
          Math.max(Math.abs(parentWorldScale.x), 0.0001),
          Math.max(Math.abs(parentWorldScale.y), 0.0001),
          Math.max(Math.abs(parentWorldScale.z), 0.0001)
        )
      );

    this.parts.set(id, {
      id,
      object: obj,
      basePos: obj.position.clone(),
      baseRot: obj.rotation.clone(),
      baseScale: obj.scale.clone(),
      meshes,
      explodeDir: explodeVec,
      localExplodeDir,
      detachProgress: 0
    });
    for (const m of meshes) {
      this.meshToPartId.set(m, id);
    }
  }

  public getRaycastTargets(): THREE.Object3D[] {
    const list: THREE.Object3D[] = [];
    for (const rec of this.parts.values()) {
      if (!this.removedParts.has(rec.id)) {
        list.push(...rec.meshes);
      }
    }
    return list;
  }

  public getPartIdFromObject(obj: THREE.Object3D): DronePartId | null {
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      const id = this.meshToPartId.get(cur);
      if (id) return id;
      cur = cur.parent;
    }
    return null;
  }

  public getPartWorldFocus(id: DronePartId): { center: THREE.Vector3; radius: number } | null {
    const rec = this.parts.get(id);
    if (!rec) return null;
    rec.object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rec.object);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() * 0.5, 0.12);
    return { center, radius };
  }

  public setExplodeTarget(factor: number): void {
    this.targetExplodeFactor = Math.max(0, Math.min(1, factor));
  }

  public setXrayMode(enabled: boolean): void {
    this.xrayMode = enabled;
    this.refreshVisualMaterials();
  }

  public setSelectedPart(id: DronePartId | null): void {
    this.selectedPart = id;
    this.refreshVisualMaterials();
  }

  public setHoveredPart(id: DronePartId | null): void {
    this.hoveredPart = id;
    this.refreshVisualMaterials();
  }

  public setRemovedParts(removed: Set<DronePartId>): void {
    this.removedParts = new Set(removed);
    for (const [id, rec] of this.parts.entries()) {
      rec.object.visible = !this.removedParts.has(id);
    }
  }

  public setActiveFault(
    fault: { partId: DronePartId; visual: FaultScenario['faultVisual'] } | null
  ): void {
    this.activeFault = fault;
    this.faultIndicatorGroup.clear();
    this.faultGlowMesh = null;
    this.faultSmokePuffs = [];

    if (fault) {
      const rec = this.parts.get(fault.partId);
      if (rec) {
        const ringGeo = new THREE.RingGeometry(0.065, 0.088, 24);
        const ringMat = new THREE.MeshBasicMaterial({
          color: fault.visual === 'skewed' ? 0xf59e0b : 0xef4444,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.9
        });
        this.faultGlowMesh = new THREE.Mesh(ringGeo, ringMat);
        rec.object.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rec.object);
        const center = box.getCenter(new THREE.Vector3());
        this.root.worldToLocal(center);
        this.faultGlowMesh.position.copy(center);
        this.faultGlowMesh.rotation.x = fault.visual === 'skewed' ? -Math.PI / 2 + 0.38 : -Math.PI / 2;
        this.faultIndicatorGroup.add(this.faultGlowMesh);

        // Smoke puffs for burnt ESC or jammed overheating motor
        if (fault.visual === 'burnt' || fault.visual === 'jammed') {
          for (let i = 0; i < 6; i++) {
            const puff = new THREE.Mesh(
              new THREE.SphereGeometry(0.022 + i * 0.004, 8, 8),
              new THREE.MeshBasicMaterial({
                color: fault.visual === 'burnt' ? 0x334155 : 0x78350f,
                transparent: true,
                opacity: 0.65
              })
            );
            puff.position.copy(center);
            this.faultIndicatorGroup.add(puff);
            this.faultSmokePuffs.push({ mesh: puff, phase: i / 6, origin: center.clone() });
          }
        }

        // Tangled debris ring on jammed motor
        if (fault.visual === 'jammed') {
          const debris = new THREE.Mesh(
            new THREE.TorusGeometry(0.052, 0.012, 6, 16),
            new THREE.MeshStandardMaterial({ color: 0x365314, roughness: 0.9 })
          );
          debris.rotation.x = Math.PI / 2;
          debris.position.copy(center);
          this.faultIndicatorGroup.add(debris);
        }

        // Jagged fracture bar on chipped propeller
        if (fault.visual === 'chipped') {
          const crack = new THREE.Mesh(
            new THREE.BoxGeometry(0.11, 0.015, 0.018),
            new THREE.MeshBasicMaterial({ color: 0xef4444 })
          );
          crack.position.copy(center).add(new THREE.Vector3(0.06, 0.01, 0));
          crack.rotation.y = 0.35;
          this.faultIndicatorGroup.add(crack);
        }
      }
    }

    this.refreshVisualMaterials();
  }

  public setFlightAppearance(isFlightMode: boolean): void {
    this.isFlightMode = isFlightMode;
    this.internalsGroup.visible = !isFlightMode;
    for (const led of this.ledMeshes) {
      led.visible = isFlightMode;
    }
    if (isFlightMode) {
      this.setUnfoldedPose();
      this.targetExplodeFactor = 0;
      this.explodeFactor = 0;
      this.selectedPart = null;
      this.hoveredPart = null;
      this.removedParts.clear();
      for (const rec of this.parts.values()) {
        rec.object.visible = true;
        rec.detachProgress = 0;
        rec.object.position.copy(rec.basePos);
        rec.object.rotation.copy(rec.baseRot);
        rec.object.scale.copy(rec.baseScale);
      }
    }
    this.refreshVisualMaterials();
  }

  private refreshVisualMaterials(): void {
    for (const [id, rec] of this.parts.entries()) {
      const isSelected = id === this.selectedPart;
      const isHovered = id === this.hoveredPart;
      const isFaulty = this.activeFault?.partId === id;
      const makeShellTransparent =
        id === 'shell_top' &&
        !this.isFlightMode &&
        (this.xrayMode || this.explodeFactor > 0.15 || (this.selectedPart !== null && !DRONE_PARTS_CATALOG[this.selectedPart].isExternal));

      for (const mesh of rec.meshes) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          if (!std || !('emissive' in std)) continue;

          if (!std.userData.origColorSaved && std.color) {
            std.userData.origColorHex = std.color.getHex();
            std.userData.origColorSaved = true;
          }

          if (isFaulty) {
            const v = this.activeFault!.visual;
            if (v === 'burnt') {
              std.color?.setHex(0x1f1410);
              std.emissive.setHex(0xea580c);
              std.emissiveIntensity = 0.85;
            } else {
              if (std.userData.origColorSaved) {
                std.color?.setHex(std.userData.origColorHex);
              }
              std.emissive.setHex(0xef4444);
              std.emissiveIntensity = 0.65;
            }
          } else if (isSelected) {
            if (std.userData.origColorSaved) std.color?.setHex(std.userData.origColorHex);
            std.emissive.setHex(0x38bdf8);
            std.emissiveIntensity = 0.55;
          } else if (isHovered) {
            if (std.userData.origColorSaved) std.color?.setHex(std.userData.origColorHex);
            std.emissive.setHex(0x0ea5e9);
            std.emissiveIntensity = 0.3;
          } else {
            if (std.userData.origColorSaved) std.color?.setHex(std.userData.origColorHex);
            std.emissive.setHex(0x000000);
            std.emissiveIntensity = 0;
          }

          if (id === 'shell_top') {
            std.transparent = makeShellTransparent;
            std.opacity = makeShellTransparent ? 0.22 : 1.0;
            std.depthWrite = !makeShellTransparent;
          }
        }
      }
    }
  }

  public update(dt: number, motorRpmPct: [number, number, number, number]): void {
    this.animTime += dt;

    // Smoothly animate Sketchfab fold/unfold clip when toggled in workbench
    if (!this.isFlightMode && this.mixer && Math.abs(this.targetFoldTime - this.foldAnimTime) > 0.005) {
      const step = Math.sign(this.targetFoldTime - this.foldAnimTime) * Math.min(Math.abs(this.targetFoldTime - this.foldAnimTime), dt * 1.4);
      this.foldAnimTime += step;
      this.mixer.setTime(this.foldAnimTime);
    }

    const prevExplode = this.explodeFactor;
    this.explodeFactor += (this.targetExplodeFactor - this.explodeFactor) * Math.min(1, dt * 8);
    if (Math.abs(prevExplode - this.explodeFactor) > 0.002) {
      this.refreshVisualMaterials();
    }

    for (const [id, rec] of this.parts.entries()) {
      // Smoothly detach the clicked/selected part outward for inspection!
      const targetDetach = !this.isFlightMode && this.selectedPart === id ? 1 : 0;
      rec.detachProgress += (targetDetach - rec.detachProgress) * Math.min(1, dt * 9);

      const baseScale = rec.id === 'shell_top' || rec.id.startsWith('arm_') || rec.id.startsWith('prop_')
        ? 0.38
        : 0.28;
      const combinedOffset = this.explodeFactor * baseScale + rec.detachProgress * 0.28;
      rec.object.position.copy(rec.basePos).addScaledVector(rec.localExplodeDir, combinedOffset);

      rec.object.scale.copy(rec.baseScale);
      if (this.activeFault?.partId === id) {
        if (this.activeFault.visual === 'swollen') {
          rec.object.scale.set(
            rec.baseScale.x * 1.24,
            rec.baseScale.y * 1.72,
            rec.baseScale.z * 1.12
          );
        } else if (this.activeFault.visual === 'skewed') {
          rec.object.rotation.set(
            rec.baseRot.x + 0.44,
            rec.baseRot.y + 0.25,
            rec.baseRot.z + 0.38
          );
        } else if (this.activeFault.visual === 'chipped') {
          rec.object.scale.set(
            rec.baseScale.x * 0.74,
            rec.baseScale.y * 1.12,
            rec.baseScale.z * 1.18
          );
          rec.object.rotation.set(
            rec.baseRot.x + 0.18,
            rec.baseRot.y,
            rec.baseRot.z + Math.sin(this.animTime * 40) * 0.04
          );
        } else if (this.activeFault.visual === 'disconnected') {
          rec.object.position.x += 0.055;
          rec.object.position.y += 0.035;
          rec.object.rotation.set(rec.baseRot.x + 0.2, rec.baseRot.y, rec.baseRot.z + 0.45);
        } else if (this.activeFault.visual === 'jammed') {
          rec.object.rotation.z = rec.baseRot.z + Math.sin(this.animTime * 45) * 0.05;
        }
      } else {
        const isProp = id.startsWith('prop_');
        if (!isProp && Math.abs(this.targetFoldTime - this.foldAnimTime) <= 0.005) {
          rec.object.rotation.x = rec.baseRot.x;
          rec.object.rotation.y = rec.baseRot.y;
          rec.object.rotation.z = rec.baseRot.z;
        }
      }
    }

    const rpmMap: Record<string, number> = {
      prop_rr: motorRpmPct[0],
      prop_fr: motorRpmPct[1],
      prop_rl: motorRpmPct[2],
      prop_fl: motorRpmPct[3]
    };
    for (const p of this.propNodes) {
      const pct = rpmMap[p.id] ?? 0;
      const isSkewedProp = this.activeFault?.partId === p.id && this.activeFault.visual === 'skewed';
      const isChippedProp = this.activeFault?.partId === p.id && this.activeFault.visual === 'chipped';

      if (pct > 0.5 && !isSkewedProp) {
        p.angle = (p.angle + p.dir * (pct / 100) * 52 * dt) % (Math.PI * 200);
        const rec = this.parts.get(p.id);
        if (rec) {
          if (p.spinAxis === 'z') {
            p.obj.rotation.x = rec.baseRot.x + (isChippedProp ? 0.16 : 0);
            p.obj.rotation.y = rec.baseRot.y;
            p.obj.rotation.z = rec.baseRot.z + p.angle;
          } else {
            p.obj.rotation.y = rec.baseRot.y + p.angle;
          }
        }
      } else if (!isSkewedProp && !isChippedProp && Math.abs(this.targetFoldTime - this.foldAnimTime) <= 0.005) {
        const rec = this.parts.get(p.id);
        if (rec) {
          p.obj.rotation.copy(rec.baseRot);
        }
      }

      // Realistic radial gradient prop-blur disc at high RPM
      const blurMat = p.blurDisc.material as THREE.MeshBasicMaterial;
      if (pct > 25 && !isSkewedProp) {
        p.blurDisc.visible = true;
        blurMat.opacity = Math.min(0.65, ((pct - 25) / 75) * 0.65);
      } else {
        p.blurDisc.visible = false;
        blurMat.opacity = 0;
      }
    }

    if (this.faultGlowMesh) {
      const s = 1 + 0.18 * Math.sin(this.animTime * 6);
      this.faultGlowMesh.scale.set(s, s, 1);
    }
    for (const sp of this.faultSmokePuffs) {
      const t = (this.animTime * 0.65 + sp.phase) % 1;
      sp.mesh.position.set(
        sp.origin.x + Math.sin(this.animTime * 3 + sp.phase * 6) * 0.025,
        sp.origin.y + t * 0.28,
        sp.origin.z + Math.cos(this.animTime * 2.5 + sp.phase * 6) * 0.025
      );
      const sc = 0.6 + t * 1.4;
      sp.mesh.scale.setScalar(sc);
      const mat = sp.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - t) * 0.65;
    }
    const blink = (Math.sin(this.animTime * 7) + 1) * 0.5;
    this.ledMeshes.forEach((m, i) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = i < 2 ? 1.2 : 0.4 + blink * 1.6;
    });
  }
}

