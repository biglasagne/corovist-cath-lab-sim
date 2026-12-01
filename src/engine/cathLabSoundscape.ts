// ============================================================================
// CoroVIST — Zero-Asset Procedural WebAudio Cardiac Cath Lab Soundscape
//   - Pitch-modulated SpO2 / ECG R-wave ping synced to live HR & AV pause
//   - Soft 7.5 fps Fluoroscopy hum vs crisp 15 fps Cine pulse clicks
//   - Subtle tactile Indeflator ratchet ticks & pressure hiss
//   - Calm IEC 60601-1-8 priority chimes for Damping / Perforation / No-Reflow
//   - 100% lazy & autoplay-safe (zero AudioContext creation until user unlock)
// ============================================================================

import type { CardiacSimulationState } from '../types/coronary';

export interface CardiacCathAudioController {
  readonly enabled: boolean;
  setEnabled(enabled: boolean): void;
  unlock(): void;
  update(simState: CardiacSimulationState, nowMs?: number): void;
  playEventCue(kind: 'milestone' | 'warning' | 'critical'): void;
  dispose(): void;
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function createCardiacCathAudio(): CardiacCathAudioController {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let fluoroOsc: OscillatorNode | null = null;
  let fluoroGain: GainNode | null = null;

  let enabled = false;
  let disposed = false;

  let lastPhase = 0;
  let beatCounter = 0;
  let lastCineClickMs = 0;
  let lastAtmQuant = 0;
  let lastAlarmMs = 0;

  function ensureContext(): AudioContext | null {
    if (disposed || !enabled) return null;
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      return ctx;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ac = new Ctor();
      const master = ac.createGain();
      master.gain.value = 0.22;
      master.connect(ac.destination);

      // Subtle low-frequency 7.5 fps fluoroscopy tube hum (starts silent at gain 0)
      const osc = ac.createOscillator();
      const oscGain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 112;
      oscGain.gain.value = 0.0;
      osc.connect(oscGain);
      oscGain.connect(master);
      osc.start();

      ctx = ac;
      masterGain = master;
      fluoroOsc = osc;
      fluoroGain = oscGain;
      return ac;
    } catch {
      return null;
    }
  }

  function scheduleTone(
    freqHz: number,
    durationSec: number,
    peakGain: number,
    delaySec = 0,
    type: OscillatorType = 'sine',
  ): void {
    const ac = ensureContext();
    if (!ac || !masterGain || ac.state !== 'running') return;
    try {
      const t0 = ac.currentTime + delaySec;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqHz, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peakGain), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(t0);
      osc.stop(t0 + durationSec + 0.015);
    } catch {
      // Ignore audio scheduling glitches during tab sleep/dispose
    }
  }

  function playEventCue(kind: 'milestone' | 'warning' | 'critical'): void {
    if (!enabled || disposed) return;
    if (kind === 'milestone') {
      scheduleTone(660, 0.08, 0.14, 0, 'sine');
      scheduleTone(880, 0.12, 0.14, 0.09, 'sine');
    } else if (kind === 'warning') {
      scheduleTone(520, 0.11, 0.16, 0, 'triangle');
      scheduleTone(440, 0.14, 0.14, 0.13, 'triangle');
    } else {
      // Calm IEC 60601-1-8 high-priority 3-pulse chime
      scheduleTone(784, 0.09, 0.18, 0, 'sine');
      scheduleTone(784, 0.09, 0.18, 0.12, 'sine');
      scheduleTone(988, 0.13, 0.2, 0.24, 'sine');
    }
  }

  function update(simState: CardiacSimulationState, nowMs = Date.now()): void {
    if (disposed || !enabled) {
      if (fluoroGain && ctx) {
        try {
          fluoroGain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
        } catch {
          // Ignore
        }
      }
      return;
    }

    const ac = ensureContext();
    if (!ac || ac.state !== 'running') return;

    // 1. SpO2 / ECG R-wave pulse ping (pitch tracks SpO2 88..100%; silent during Adenosine AV pause beat)
    const phase = simState.kinematics.cardiacPhase;
    const crossedRWave =
      (lastPhase > 0.85 && phase < 0.2) || (lastPhase < 0.025 && phase >= 0.025);
    if (crossedRWave) {
      beatCounter++;
      const pausedBeat =
        simState.hemo.rhythm === 'av_pause' && beatCounter % 2 === 1;
      if (!pausedBeat) {
        const spo2 = Math.max(85, Math.min(100, simState.hemo.spo2));
        // Standard pulse-ox pitch map: 100% -> 710 Hz, dropping cleanly as SpO2 falls
        const freq = 440 + (spo2 - 85) * 18;
        scheduleTone(freq, 0.065, 0.11, 0, 'sine');
      }
    }
    lastPhase = phase;

    // 2. X-Ray Fluoro (7.5 fps subtle hum) vs Cine (15 fps crisp pulse clicks)
    if (fluoroGain && fluoroOsc) {
      const fluoroOn = simState.fluoroPedalDown;
      const cineOn = simState.contrast.cineActive && fluoroOn;
      const targetGain = cineOn ? 0.055 : fluoroOn ? 0.028 : 0.0;
      const targetFreq = cineOn ? 148 : 108;
      fluoroGain.gain.setTargetAtTime(targetGain, ac.currentTime, 0.03);
      fluoroOsc.frequency.setTargetAtTime(targetFreq, ac.currentTime, 0.04);

      if (cineOn && nowMs - lastCineClickMs >= 67) {
        // 15 fps cine pulse tick (~66.7 ms)
        lastCineClickMs = nowMs;
        scheduleTone(1320, 0.014, 0.035, 0, 'square');
      }
    }

    // 3. Indeflator tactile ratchet click per 1 ATM step
    const atmQuant = Math.round(simState.coaxial.indeflator.pressureAtm);
    if (atmQuant !== lastAtmQuant) {
      const rising = atmQuant > lastAtmQuant;
      lastAtmQuant = atmQuant;
      scheduleTone(rising ? 960 : 420, 0.022, 0.05, 0, 'triangle');
    }

    // 4. Calm periodic IEC clinical crisis chime (throttled every 3.8 s)
    const criticalCrisis =
      simState.hemo.pressureStatus === 'ventricularized' ||
      (simState.complications.perforation.active && !simState.complications.perforation.sealed) ||
      simState.complications.noReflow.active;
    const warningCrisis =
      simState.hemo.pressureStatus === 'damped' ||
      simState.complications.vasospasm.active ||
      simState.complications.ischemia.active;

    if ((criticalCrisis || warningCrisis) && nowMs - lastAlarmMs >= 3800) {
      lastAlarmMs = nowMs;
      playEventCue(criticalCrisis ? 'critical' : 'warning');
    }
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled(next: boolean) {
      enabled = next;
      if (enabled) {
        ensureContext();
      } else if (fluoroGain && ctx) {
        try {
          fluoroGain.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
        } catch {
          // Ignore
        }
      }
    },
    unlock() {
      if (disposed) return;
      if (!enabled) enabled = true;
      ensureContext();
    },
    update,
    playEventCue,
    dispose() {
      disposed = true;
      enabled = false;
      try {
        fluoroOsc?.stop();
      } catch {
        // Ignore
      }
      if (ctx) {
        void ctx.close().catch(() => {});
      }
      ctx = null;
      masterGain = null;
      fluoroOsc = null;
      fluoroGain = null;
    },
  };
}
