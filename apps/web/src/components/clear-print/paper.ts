import { useEffect, useRef, type PointerEvent } from "react";

export const grades = ["N", "R", "SR", "SSR", "UR", "LR", "XR"] as const;
export type Grade = typeof grades[number];
export function gradeOf(rarity: string | null) {
  return grades.find(grade => grade === rarity);
}
export const finish = {
  N:   { duration: 1280, motes: 0 },
  R:   { duration: 1450, motes: 3 },
  SR:  { duration: 1630, motes: 8 },
  SSR: { duration: 1850, motes: 14 },
  UR:  { duration: 2010, motes: 18 },
  LR:  { duration: 2210, motes: 24 },
  XR:  { duration: 2480, motes: 32 },
};

function spring() {
  return { value: 0, target: 0, speed: 0 };
}

function step(axis: ReturnType<typeof spring>, seconds: number) {
  axis.speed += (390 * (axis.target - axis.value) - 27 * axis.speed) * seconds;
  axis.value += axis.speed * seconds;
  if (Math.abs(axis.speed) + Math.abs(axis.target - axis.value) > .002) return true;
  axis.value = axis.target;
  axis.speed = 0;
  return false;
}

export function usePaper(reduced: boolean, sealed: boolean, develop: () => void, onTap?: (button: HTMLButtonElement) => void) {
  const surface = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ pointer: number; left: number; top: number } | null>(null);
  const motion = useRef({ horizontal: spring(), vertical: spring(), lift: spring(), frame: 0, last: 0 });
  const state = motion.current;

  useEffect(() => () => {
    cancelAnimationFrame(state.frame);
    state.frame = 0;
  }, [state]);

  function tick(now: number) {
    const seconds = Math.min(.025, (now - state.last) / 1000);
    state.last = now;
    const moving = [state.horizontal, state.vertical, state.lift].map(axis => step(axis, seconds));
    const style = surface.current?.style;
    const horizontal = state.horizontal.value;
    const vertical = state.vertical.value;
    style?.setProperty("--turn", (horizontal * 17).toFixed(2) + "deg");
    style?.setProperty("--nod", (-vertical * 15).toFixed(2) + "deg");
    style?.setProperty("--pull", (-state.lift.value * 16).toFixed(2) + "%");
    style?.setProperty("--light-x", (50 + horizontal * 51).toFixed(1) + "%");
    style?.setProperty("--light-y", (50 + vertical * 51).toFixed(1) + "%");
    style?.setProperty("--shine", Math.min(1, Math.hypot(horizontal, vertical)).toFixed(2));
    style?.setProperty("--shade-x", (horizontal * -18).toFixed(1) + "px");
    style?.setProperty("--shade-y", (vertical * -14 + state.lift.value * 18).toFixed(1) + "px");
    state.frame = moving.some(Boolean) ? requestAnimationFrame(tick) : 0;
  }

  function aim(horizontal = 0, vertical = 0, lift = 0) {
    state.horizontal.target = reduced ? 0 : horizontal;
    state.vertical.target = reduced ? 0 : vertical;
    state.lift.target = reduced ? 0 : lift;
    if (!state.frame) {
      state.last = performance.now();
      state.frame = requestAnimationFrame(tick);
    }
  }

  function track(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current;
    if (reduced || !event.isPrimary || (!start && event.pointerType !== "mouse")) return;
    const box = event.currentTarget.getBoundingClientRect();
    const clamp = (value: number) => Math.min(1, Math.max(-1, value));
    const power = sealed ? .64 : 1;
    aim(
      power * clamp(2 * (event.clientX - box.left) / box.width - 1),
      power * clamp(2 * (event.clientY - box.top) / box.height - 1),
      sealed && start ? Math.max(0, clamp((start.top - event.clientY) / 110)) : 0,
    );
  }

  function release() {
    drag.current = null;
    aim();
  }

  return {
    ref: surface,
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, left: event.clientX, top: event.clientY };
      track(event);
    },
    onPointerMove: track,
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      const start = drag.current;
      if (!start || start.pointer !== event.pointerId) return;
      release();
      const distance = Math.hypot(event.clientX - start.left, event.clientY - start.top);
      if (sealed && (distance < 12 || start.top - event.clientY > 30)) develop();
      else if (!sealed && distance < 8) onTap?.(event.currentTarget);
    },
    onPointerLeave() { if (!drag.current) aim(); },
    onPointerCancel: release,
    onLostPointerCapture(event: PointerEvent<HTMLButtonElement>) {
      if (drag.current?.pointer === event.pointerId) release();
    },
    onClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (event.detail !== 0) return;
      if (sealed) develop();
      else onTap?.(event.currentTarget);
    },
    onBlur: release,
  };
}
