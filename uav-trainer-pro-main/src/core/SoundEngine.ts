export class SoundEngine {
  private ctx: AudioContext | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscHarmonic: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;
  private enabled = true;
  private initialized = false;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled && this.motorGain && this.ctx) {
      this.motorGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  private ensureInit(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.initialized) {
      this.initialized = true;
      this.oscMain = this.ctx.createOscillator();
      this.oscHarmonic = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      this.motorGain = this.ctx.createGain();

      this.oscMain.type = 'sawtooth';
      this.oscHarmonic.type = 'triangle';
      this.oscMain.frequency.value = 110;
      this.oscHarmonic.frequency.value = 220;

      filter.type = 'lowpass';
      filter.frequency.value = 680;
      this.motorGain.gain.value = 0;

      this.oscMain.connect(filter);
      this.oscHarmonic.connect(filter);
      filter.connect(this.motorGain);
      this.motorGain.connect(this.ctx.destination);

      this.oscMain.start();
      this.oscHarmonic.start();
    }
    return this.ctx;
  }

  public playArmSequence(): void {
    const ctx = this.ensureInit();
    if (!ctx) return;
    // Classic BLHeli/ESC startup tones
    const notes = [880, 1175, 1568, 2093];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.085;
      g.gain.setValueAtTime(0.06, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.075);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.08);
    });
  }

  public playCrash(): void {
    const ctx = this.ensureInit();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(160, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(35, ctx.currentTime + 0.25);
    g.gain.setValueAtTime(0.14, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  }

  public playCheckpointBeep(): void {
    const ctx = this.ensureInit();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1320, ctx.currentTime);
    osc.frequency.setValueAtTime(1760, ctx.currentTime + 0.07);
    g.gain.setValueAtTime(0.07, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  }

  public updateMotors(armed: boolean, avgRpmPct: number): void {
    if (!this.enabled || !this.ctx || !this.oscMain || !this.oscHarmonic || !this.motorGain) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!armed || avgRpmPct <= 1) {
      this.motorGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }
    const baseFreq = 95 + avgRpmPct * 2.4;
    this.oscMain.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.oscHarmonic.frequency.setTargetAtTime(baseFreq * 2.02, now, 0.04);
    const vol = 0.018 + (avgRpmPct / 100) * 0.038;
    this.motorGain.gain.setTargetAtTime(vol, now, 0.05);
  }
}
