export type AppTab = 'flight' | 'workbench' | 'diagnostics' | 'preflight';

export type QualityPreset = 'auto' | 'high' | 'medium' | 'low';
export type ResolvedQuality = 'high' | 'medium' | 'low';
export type FlightMode = 'angle' | 'acro';
export type InspectionView = 'iso' | 'front' | 'rear' | 'left' | 'right' | 'top' | 'camera';
export type InputMode = 'auto' | 'gamepad' | 'touch' | 'keyboard';
export type ThrottleMode = 'rc' | 'gamepad';

export type DronePartId =
  | 'shell_top'
  | 'arm_fl'
  | 'arm_fr'
  | 'arm_rl'
  | 'arm_rr'
  | 'prop_fl'
  | 'prop_fr'
  | 'prop_rl'
  | 'prop_rr'
  | 'battery_lipo'
  | 'flight_controller'
  | 'esc_4in1'
  | 'gps_module'
  | 'camera_gimbal'
  | 'rx_elrs'
  | 'vtx_module';

export interface DronePartSpec {
  id: DronePartId;
  name: string;
  category: 'frame' | 'propulsion' | 'electronics' | 'power' | 'navigation' | 'payload';
  categoryLabel: string;
  isExternal: boolean;
  summary: string;
  specs: string[];
  commonFaults: string[];
  flightImpact: string;
  explodeOffset: [number, number, number];
  disassemblyOrder: number;
}

export interface FaultScenario {
  id: string;
  title: string;
  difficulty: 'Базовый' | 'Средний' | 'Продвинутый';
  symptom: string;
  pilotReport: string;
  faultyPartId: DronePartId;
  faultVisual: 'burnt' | 'swollen' | 'chipped' | 'disconnected' | 'jammed' | 'skewed';
  multimeter: {
    batteryVoltage: string;
    escResistance: string;
    bec5v: string;
    notes: string;
  };
  motorTest: {
    m1: number; // % nominal rpm
    m2: number;
    m3: number;
    m4: number;
    vibrationG: number;
  };
  repairOptions: {
    id: string;
    label: string;
    isCorrect: boolean;
    feedback: string;
  }[];
  explanation: string;
}

export interface ControlAxes {
  throttle: number; // 0..1
  yaw: number;      // -1..1
  pitch: number;    // -1..1
  roll: number;     // -1..1
  armed: boolean;
  source: 'gamepad' | 'touch' | 'keyboard';
  gamepadName: string | null;
}

export interface CalibrationConfig {
  deadzone: number;     // 0..0.15
  expo: number;         // 0..0.6
  rates: number;        // 0.5..1.5
  throttleMode: ThrottleMode;
  invertThrottle: boolean;
  invertPitch: boolean;
}
