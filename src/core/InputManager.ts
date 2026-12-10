import { CalibrationConfig, ControlAxes, InputMode } from '../types/uav';

export type KeyboardLayout = 'wasd' | 'mode2';

export class InputManager {
  private keys = new Set<string>();
  private touchAxes = { throttle: 0.52, yaw: 0, pitch: 0, roll: 0 };
  private touchActiveLeft = false;
  private touchActiveRight = false;
  private keyboardThrottle = 0.0;
  private isTouchCapable = false;
  private preferredMode: InputMode = 'auto';
  private keyboardLayout: KeyboardLayout = 'wasd';
  private flightKeysEnabled = false;
  private armed = false;
  private activeGamepadName: string | null = null;
  private calibration: CalibrationConfig = {
    deadzone: 0.04,
    expo: 0.25,
    rates: 1.0,
    throttleMode: 'rc',
    invertThrottle: false,
    invertPitch: false
  };

  private onGamepadStatusChange?: (connected: boolean, name: string | null) => void;
  private onAutoArm?: () => void;

  constructor(
    onGamepadStatusChange?: (connected: boolean, name: string | null) => void,
    onAutoArm?: () => void
  ) {
    this.onGamepadStatusChange = onGamepadStatusChange;
    this.onAutoArm = onAutoArm;
    this.isTouchCapable =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  }

  public attach(): () => void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    return () => this.destroy();
  }

  public destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
  }

  public setFlightKeysEnabled(enabled: boolean): void {
    this.flightKeysEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
    }
  }

  public setKeyboardLayout(layout: KeyboardLayout): void {
    this.keyboardLayout = layout;
  }

  public getKeyboardLayout(): KeyboardLayout {
    return this.keyboardLayout;
  }

  private handleWindowBlur = (): void => {
    this.keys.clear();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    this.keys.add(e.code);

    if (this.flightKeysEnabled) {
      if (
        ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)
      ) {
        e.preventDefault();
      }
      // Blur select/button so Arrow/Space keys never scroll dropdowns instead of flying
      if (tag === 'SELECT' || tag === 'BUTTON') {
        (e.target as HTMLElement).blur();
      }

      const isFlightKey = [
        'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE',
        'Space', 'ShiftLeft', 'ShiftRight', 'KeyC',
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'
      ].includes(e.code);

      if (isFlightKey && !this.armed) {
        this.armed = true;
        this.keyboardThrottle = 0.56;
        this.onAutoArm?.();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleGamepadConnected = (e: GamepadEvent): void => {
    this.activeGamepadName = e.gamepad.id;
    this.onGamepadStatusChange?.(true, e.gamepad.id);
  };

  private handleGamepadDisconnected = (): void => {
    const gps = navigator.getGamepads?.() ?? [];
    const alive = Array.from(gps).find((g) => g && g.connected);
    this.activeGamepadName = alive ? alive.id : null;
    this.onGamepadStatusChange?.(!!alive, this.activeGamepadName);
  };

  public setPreferredMode(mode: InputMode): void {
    this.preferredMode = mode;
  }

  public getPreferredMode(): InputMode {
    return this.preferredMode;
  }

  public setCalibration(next: Partial<CalibrationConfig>): void {
    this.calibration = { ...this.calibration, ...next };
  }

  public getCalibration(): CalibrationConfig {
    return { ...this.calibration };
  }

  public getIsTouchCapable(): boolean {
    return this.isTouchCapable;
  }

  public setArmed(armed: boolean): void {
    this.armed = armed;
    if (!armed) {
      this.keyboardThrottle = 0;
    } else if (this.keyboardThrottle < 0.45) {
      this.keyboardThrottle = 0.52;
    }
  }

  public isArmed(): boolean {
    return this.armed;
  }

  public setKeyboardThrottle(val: number): void {
    this.keyboardThrottle = Math.max(0, Math.min(1, val));
  }

  public setTouchAxes(axes: Partial<typeof this.touchAxes>, activeSide?: { left?: boolean; right?: boolean }): void {
    this.touchAxes = { ...this.touchAxes, ...axes };
    if (activeSide?.left !== undefined) this.touchActiveLeft = activeSide.left;
    if (activeSide?.right !== undefined) this.touchActiveRight = activeSide.right;
    if ((activeSide?.left || activeSide?.right) && !this.armed) {
      this.armed = true;
      this.onAutoArm?.();
    }
  }

  private applyDeadzoneAndExpo(raw: number): number {
    const dz = this.calibration.deadzone;
    if (Math.abs(raw) < dz) return 0;
    const sign = Math.sign(raw);
    const norm = (Math.abs(raw) - dz) / (1 - dz);
    const expo = this.calibration.expo;
    const shaped = norm * (1 - expo) + Math.pow(norm, 3) * expo;
    return Math.max(-1, Math.min(1, sign * shaped * this.calibration.rates));
  }

  public pollGamepad(): { connected: boolean; name: string | null; rawAxes: number[] } {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) {
      return { connected: false, name: null, rawAxes: [] };
    }
    const gps = navigator.getGamepads();
    const gp = Array.from(gps).find((g) => g && g.connected);
    if (!gp) {
      return { connected: false, name: null, rawAxes: [] };
    }
    this.activeGamepadName = gp.id;
    return {
      connected: true,
      name: gp.id,
      rawAxes: Array.from(gp.axes)
    };
  }

  public getAxes(dt: number): ControlAxes {
    const gpInfo = this.pollGamepad();
    const useGamepad =
      (this.preferredMode === 'auto' && gpInfo.connected) ||
      (this.preferredMode === 'gamepad' && gpInfo.connected);

    if (useGamepad) {
      const axes = gpInfo.rawAxes;
      const rawYaw = axes[0] ?? 0;
      let rawThr = -(axes[1] ?? 0);
      if (this.calibration.invertThrottle) rawThr = -rawThr;

      const rawRoll = axes[2] ?? 0;
      let rawPitch = -(axes[3] ?? 0);
      if (this.calibration.invertPitch) rawPitch = -rawPitch;

      let throttle = 0;
      if (this.calibration.throttleMode === 'rc') {
        throttle = Math.max(0, Math.min(1, (rawThr + 1) / 2));
      } else {
        const gps = navigator.getGamepads();
        const gp = Array.from(gps).find((g) => g && g.connected);
        const rt = gp?.buttons[7]?.value ?? 0;
        const lt = gp?.buttons[6]?.value ?? 0;
        if (rt > 0.05 || lt > 0.05) {
          throttle = Math.max(0, Math.min(1, 0.52 + (rt - lt) * 0.48));
        } else {
          throttle = Math.max(0, Math.min(1, 0.52 + this.applyDeadzoneAndExpo(rawThr) * 0.48));
        }
      }

      return {
        throttle,
        yaw: this.applyDeadzoneAndExpo(rawYaw),
        pitch: this.applyDeadzoneAndExpo(rawPitch),
        roll: this.applyDeadzoneAndExpo(rawRoll),
        armed: this.armed,
        source: 'gamepad',
        gamepadName: gpInfo.name
      };
    }

    const anyTouchDragging = this.touchActiveLeft || this.touchActiveRight;
    const useTouchOnly = this.preferredMode === 'touch';

    if (useTouchOnly || (this.preferredMode !== 'keyboard' && anyTouchDragging)) {
      return {
        throttle: Math.max(0, Math.min(1, this.touchAxes.throttle)),
        yaw: this.applyDeadzoneAndExpo(this.touchAxes.yaw),
        pitch: this.applyDeadzoneAndExpo(this.touchAxes.pitch),
        roll: this.applyDeadzoneAndExpo(this.touchAxes.roll),
        armed: this.armed,
        source: 'touch',
        gamepadName: null
      };
    }

    // Keyboard input:
    if (this.keyboardLayout === 'wasd') {
      // Intuitive PC Flight:
      // W/S (or ArrowUp/ArrowDown) = Forward / Backward (Pitch)
      // A/D = Strafe Left / Right (Roll)
      // Q/E (or ArrowLeft/ArrowRight) = Rotate Yaw Left / Right
      // Space = Climb Up, Shift/C = Descend Down
      const climbUp = this.keys.has('Space');
      const climbDown =
        this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyC');

      if (climbUp) {
        this.keyboardThrottle = Math.min(1, Math.max(0.68, this.keyboardThrottle + dt * 1.4));
      } else if (climbDown) {
        this.keyboardThrottle = Math.max(0.05, Math.min(0.36, this.keyboardThrottle - dt * 1.4));
      } else if (this.armed) {
        this.keyboardThrottle += (0.52 - this.keyboardThrottle) * Math.min(1, dt * 6.0);
      }

      let pitch = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) pitch += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) pitch -= 1;

      let roll = 0;
      if (this.keys.has('KeyA')) roll -= 1;
      if (this.keys.has('KeyD')) roll += 1;

      let yaw = 0;
      if (this.keys.has('KeyQ') || this.keys.has('ArrowLeft')) yaw -= 1;
      if (this.keys.has('KeyE') || this.keys.has('ArrowRight')) yaw += 1;

      return {
        throttle: this.keyboardThrottle,
        yaw: yaw * this.calibration.rates,
        pitch: pitch * this.calibration.rates,
        roll: roll * this.calibration.rates,
        armed: this.armed,
        source: 'keyboard',
        gamepadName: null
      };
    }

    // Classic Mode 2 on keyboard:
    // W/S or Space/Shift = Throttle, A/D = Yaw, Arrows = Pitch/Roll
    const thrUp = this.keys.has('KeyW') || this.keys.has('Space');
    const thrDown =
      this.keys.has('KeyS') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (thrUp) {
      this.keyboardThrottle = Math.min(1, Math.max(0.68, this.keyboardThrottle + dt * 1.2));
    } else if (thrDown) {
      this.keyboardThrottle = Math.max(0.05, Math.min(0.36, this.keyboardThrottle - dt * 1.2));
    } else if (this.armed) {
      this.keyboardThrottle += (0.52 - this.keyboardThrottle) * Math.min(1, dt * 5.0);
    }

    let yaw = 0;
    if (this.keys.has('KeyA')) yaw -= 1;
    if (this.keys.has('KeyD')) yaw += 1;

    let pitch = 0;
    if (this.keys.has('ArrowUp')) pitch += 1;
    if (this.keys.has('ArrowDown')) pitch -= 1;

    let roll = 0;
    if (this.keys.has('ArrowLeft')) roll -= 1;
    if (this.keys.has('ArrowRight')) roll += 1;

    return {
      throttle: this.keyboardThrottle,
      yaw: yaw * this.calibration.rates,
      pitch: pitch * this.calibration.rates,
      roll: roll * this.calibration.rates,
      armed: this.armed,
      source: 'keyboard',
      gamepadName: null
    };
  }
}
