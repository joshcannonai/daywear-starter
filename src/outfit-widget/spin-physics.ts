// Rotation physics for the outfit widget. Angles are degrees and are
// not wrapped, so the spin stays continuous across many turns.

export interface SpinState {
  angle: number;
  /** Degrees per second. */
  velocity: number;
  /** Spring target; null while coasting on inertia. */
  target: number | null;
}

export const SPIN_TUNING = {
  stiffness: 90,
  damping: 15,
  friction: 3.4,
  /** A coast that would come to rest within this many degrees of front/back snaps to it. */
  snapRange: 38,
  restVelocity: 4,
  restDistance: 0.15,
  maxVelocity: 1400,
};

/** Detents repeat every detentStep degrees (180 for front/back, 45 for 8-angle turntables). */
export function nearestDetent(angle: number, detentStep = 180): number {
  return Math.round(angle / detentStep) * detentStep;
}

/** 0 front, 180 back, in [0, 360). */
export function normalizeAngle(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

/** Signed angle in (-180, 180], 0 = front. */
export function signedAngle(angle: number): number {
  const n = normalizeAngle(angle);
  return n > 180 ? n - 360 : n;
}

/** True when the back of the outfit faces the viewer (past the ±90° face swap). */
export function isBackFacing(angle: number): boolean {
  const n = normalizeAngle(angle);
  return n > 90 && n < 270;
}

export function clampVelocity(v: number): number {
  return Math.max(-SPIN_TUNING.maxVelocity, Math.min(SPIN_TUNING.maxVelocity, v));
}

function snapRangeFor(detentStep: number): number {
  return detentStep < 180 ? detentStep / 2 + 0.5 : SPIN_TUNING.snapRange;
}

/** Chooses where a released spin should settle: a detent if it coasts near one, else nowhere. */
export function releaseTarget(angle: number, velocity: number, detentStep = 180): number | null {
  const projected = angle + velocity / SPIN_TUNING.friction;
  const detent = nearestDetent(projected, detentStep);
  return Math.abs(projected - detent) <= snapRangeFor(detentStep) ? detent : null;
}

/** Advances the simulation by dt seconds. Returns the new state and whether it has come to rest. */
export function stepSpin(state: SpinState, dt: number, detentStep = 180): { state: SpinState; resting: boolean } {
  const h = Math.min(Math.max(dt, 0), 1 / 20);
  let { angle, velocity, target } = state;
  if (target !== null) {
    const steps = Math.max(1, Math.ceil(h / (1 / 240)));
    const sh = h / steps;
    for (let i = 0; i < steps; i++) {
      const accel = -SPIN_TUNING.stiffness * (angle - target) - SPIN_TUNING.damping * velocity;
      velocity += accel * sh;
      angle += velocity * sh;
    }
    const resting =
      Math.abs(angle - target) < SPIN_TUNING.restDistance && Math.abs(velocity) < SPIN_TUNING.restVelocity;
    return resting ? { state: { angle: target, velocity: 0, target }, resting } : { state: { angle, velocity, target }, resting };
  }
  velocity *= Math.exp(-SPIN_TUNING.friction * h);
  angle += velocity * h;
  if (Math.abs(velocity) < 60) {
    const detent = nearestDetent(angle, detentStep);
    if (Math.abs(angle - detent) <= snapRangeFor(detentStep)) return { state: { angle, velocity, target: detent }, resting: false };
    if (Math.abs(velocity) < SPIN_TUNING.restVelocity) return { state: { angle, velocity: 0, target: null }, resting: true };
  }
  return { state: { angle, velocity, target: null }, resting: false };
}

/** Rotation frame index for garments with 8 or 16 captured angles. */
export function frameIndexForAngle(angle: number, frameCount: number): number {
  const step = 360 / frameCount;
  return Math.round(normalizeAngle(angle) / step) % frameCount;
}

/** Brightness falloff at side angles (cosine foreshortening of light). */
export function sideShade(angle: number): number {
  return 0.82 + 0.18 * Math.abs(Math.cos((angle * Math.PI) / 180));
}

/** Specular highlight position in percent across a face, sweeping as the outfit turns. */
export function sheenPosition(angle: number): number {
  return 50 - 130 * Math.sin((angle * Math.PI) / 180);
}
