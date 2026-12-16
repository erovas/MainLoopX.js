# MainLoopX.js

A well-constructed main loop for JavaScript games and other animated or time-dependent applications.

**Version 2.0.0**

> Based on [MainLoop.js](https://github.com/IceCreamYou/MainLoop.js) with substantial improvements — most notably a **class-based, instanceable design**, a **unified event system**, and **real lifecycle semantics** (`pause` ≠ `stop`).  
> Tools for this library can be found at [MainLoopX_tools](https://github.com/erovas/MainLoopX_tools).

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://github.com/erovas/MainLoopX.js/blob/main/LICENSE)
[![Version](https://img.shields.io/badge/version-2.0.0-brightgreen)](https://github.com/erovas/MainLoopX.js)
[![Dependencies](https://img.shields.io/badge/dependencies-none-success)](https://github.com/erovas/MainLoopX.js)

---

## Table of Contents

- [What's New in v2](#whats-new-in-v2)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Lifecycle](#lifecycle)
- [Configuration](#configuration)
- [Events (Phases)](#events-phases)
- [Error Handling](#error-handling)
- [State Management](#state-management)
- [Time Sources](#time-sources)
- [Scheduler and Clock](#scheduler-and-clock)
- [API Reference](#api-reference)
- [Examples](#examples)
- [Migration from v1.x](#migration-from-v1x)
- [License](#license)

---

## What's New in v2

- **Class-based, not singleton** — `new MainLoopX()` per instance; no global pollution.
- **Unified event system** — hooks and notifications are the same mechanism (`on(phase, handler)`); no more `.dev` / `.advanced` namespaces.
- **Explicit lifecycle** — `idle → running ⇄ paused → idle`, with proper `pause()` / `resume()` / `stop()`.
- **Real pause/resume** — `pause()` preserves state; `resume()` compensates for paused time so `frameDelta` does not accumulate.
- **Error isolation** — every handler runs inside a `try/catch`; failures are routed through a configurable policy.
- **Injectable Scheduler** — testable without `requestAnimationFrame`; works in Web Workers.
- **Validated config** — `setConfig()` throws on invalid values; no silent failures.
- **20 observable phases** — `fps`, `panic`, `catchup`, `slowframe`, `visibility`, `configchange`, `error`, and more.

---

## Installation

`MainLoopX.js` is an ES module that exports a single class:

```javascript
import { MainLoopX } from './MainLoopX.js';
```

> ⚠️ The v1 global `window.MainLoopX` no longer exists. Use `import` or a bundler.

---

## Quick Start

```javascript
import { MainLoopX } from './MainLoopX.js';

let x = 0;
const velocity = 100; // px per second

const loop = new MainLoopX()
  .on('update', ({ timeStep }) => {
    x += velocity * (timeStep / 1000);
  })
  .on('draw', ({ alpha }) => {
    ctx.fillRect(x, 10, 10, 10);
  })
  .on('fps', ({ fps }) => {
    hud.textContent = fps.toFixed(1);
  })
  .on('panic', () => {
    quality.reduce();
  })
  .start();
```

---

## Lifecycle

The loop has three states: `idle`, `running`, and `paused`.

```
start()          pause()          resume()
idle ──────────► running ◄────────────► paused
  ▲                │                         │
  │                │ stop()                  │
  └────────────────┘                         │
        stop() ◄─────────────────────────────┘
```

| Method | Effect |
|---|---|
| `start()` | Starts from `idle`, or resumes from `paused`. **No-op if already running.** |
| `pause()` | Cancels rAF; **preserves state**. Resumable. |
| `resume()` | Resumes from `paused`, **compensating for paused time** so `frameDelta` doesn't accumulate. |
| `stop()` | Cancels rAF and **resets all timing to `0`**. Returns to `idle`. |
| `destroy()` | Permanent teardown; unbinds DOM listeners, clears all handlers, and stops if running. |

`loop.lifecycle` returns the current state (`'idle' | 'running' | 'paused'`).  
Convenience getters: `isRunning`, `isPaused`, `isIdle`.

> **Calling `stop()` / `pause()` from inside a handler** aborts the current frame immediately. No remaining phases run after the lifecycle transition: if you `pause()` in `update`, the rest of the `while`, `draw`, `end`, `firstframe`, and `slowframe` are skipped.

> **Do not call `stop()` followed by `start()` inside the same handler** — the in-flight frame is invalidated mid-way. Restart from outside the frame (e.g., `setTimeout(0)`) or from a `pause` + `resume` cycle.

---

## Configuration

Set at construction or via `setConfig(key, value)`. All values are validated; invalid values throw `TypeError`.

```javascript
const loop = new MainLoopX({
  config: {
    simulationTimeStep: 1000 / 120, // ms per simulation step
    timeStep: 1000 / 120,           // dt passed to update()
    frameDelay: 1000 / 60,          // ms between rendered frames (FPS cap)
    fpsUpdateInterval: 1000,        // ms between FPS samples
    fpsAlpha: 0.9,                  // EMA weight (0..1)
    maxUpdateSteps: 240,            // anti "spiral of death" cap
    frameBudget: 16,                // ms; emits 'slowframe' if exceeded
    pauseOnHidden: true,            // auto-pause on tab visibility
    timeScale: 1,                   // global simulation speed multiplier
    maxFrameDelta: 250,             // max ms added to frameDelta per frame
  },
});
```

| Key | Default | Valid | Description |
|---|---|---|---|
| `simulationTimeStep` | `1000/60` | `> 0` | Fixed simulation step (ms). |
| `timeStep` | `1000/60` | `> 0` | `dt` delivered to `update` handlers. |
| `frameDelay` | `1000/60` | `>= 0` | Min ms between rendered frames. `0` = uncapped. |
| `fpsUpdateInterval` | `1000` | `> 0` | ms between FPS EMA samples. |
| `fpsAlpha` | `0.9` | `0..1` | EMA smoothing weight. |
| `maxUpdateSteps` | `240` | int `>= 1` | Max `update` calls per frame before `panic`. |
| `frameBudget` | `0` | `>= 0` | Wall-clock budget (ms); `0` disables `slowframe`. |
| `pauseOnHidden` | `false` | boolean | Auto-pause/resume on `visibilitychange`. |
| `timeScale` | `1` | `>= 0` | Global simulation speed multiplier. `2` = 2× updates/sec (same `timeStep`). `0` pauses simulation while rendering continues (`alpha = 0`). |
| `maxFrameDelta` | `250` | `>= 0` | Max ms added to `frameDelta` per frame. `0` disables the cap. |

**Convenience:** `setMaxFPS(fps)` is shorthand for `setConfig('frameDelay', 1000 / fps)`.

Every successful `setConfig` call emits `configchange` with `{ key, value, oldValue, config }`. Reassigning the same value is a no-op (no event).

> **`maxFrameDelta` vs `maxUpdateSteps`**: `maxFrameDelta` caps **input** (how much real time enters the accumulator in a single frame). `maxUpdateSteps` caps **work** (how many `update` calls run in a single frame). They are orthogonal.

### Time Scaling

`timeScale` multiplies the **update frequency** without changing `timeStep` — each `update` still receives the same `dt`, but more or fewer run per second:

- `timeScale = 2` → 2× speed (twice as many updates/sec, same `dt`)
- `timeScale = 0.5` → half speed
- `timeScale = 0` → simulation paused, rendering continues with `alpha = 0`

```javascript
loop.setConfig('timeScale', 0.5); // slow-mo
loop.timeScale = 2;               // 2× speed (getter/setter delegates to setConfig)
loop.timeScale = 0;               // pause simulation, keep rendering
```

### Handling a Stalled Tab

```javascript
const loop = new MainLoopX({
  config: {
    maxFrameDelta: 250, // 5-second block → only 250ms enters the accumulator
    pauseOnHidden: true, // bonus: pause when the tab is hidden
  },
});
```

---

## Events (Phases)

`loop.on(phase, handler)` registers a handler. `loop.off(phase, handler)` removes it.  
**Multiple handlers per phase are allowed** (executed in insertion order — if handler `A` returns `false` on a `canAbort` phase, subsequent handlers in that phase do not run).

```javascript
loop.on('fps', ({ fps }) => console.log(fps));
```

All payloads are frozen. Handlers cannot mutate `payload.timeStep`, `payload.alpha`, `payload.state`, etc.

### Frame Phases — `canAbort: true`

Returning `false` or throwing **aborts the rest of the frame**.

| Phase | When | Payload |
|---|---|---|
| `raw` | Every rAF, before FPS cap | `{ timestamp, state }` |
| `begin` | Frame that will simulate | `{ timestamp, state }` |
| `update` | Each simulation step | `{ timeStep, state }` |
| `draw` | After simulation, with interpolation | `{ alpha, state }` — `alpha ∈ [0, 1)` |
| `end` | End of frame | `{ timestamp, state }` |

> **`alpha` interpolation**: `alpha = frameDelta / effectiveSimStep`, always in `[0, 1)`. It represents the fraction of the next simulation step that has already elapsed, so a renderer can interpolate between the previous and current simulation states.

> **No rollback**: aborting a frame via `return false` (or `pause()` / `stop()` from inside a handler) does not undo work already performed by earlier handlers in the same phase.

### Lifecycle Phases — `canAbort: false`

| Phase | When | Payload |
|---|---|---|
| `start` | Loop entered `running` | `{ timestamp, state }` |
| `pause` | Loop entered `paused` | `{ timestamp, state }` |
| `resume` | Loop entered `running` from `paused` | `{ timestamp, pausedDuration, state }` |
| `stop` | Loop returned to `idle` | `{ state }` |
| `destroy` | Instance torn down | `{ state }` |
| `reset` | Dispatched by `resetUser()` | `{ state }` |

### Frame Notifications — `canAbort: false`

| Phase | When | Payload |
|---|---|---|
| `tick` | Every rAF (before FPS cap) | `{ timestamp, state }` |
| `firstframe` | First `end` after `start()` | `{ timestamp, state }` |
| `fps` | FPS EMA updated | `{ fps, state }` |
| `panic` | `maxUpdateSteps` reached with simulation work still pending | `{ frameDelta, numUpdateSteps, state }` |
| `catchup` | First non-panicking frame after a panicking one | `{ timestamp, state }` |
| `slowframe` | `clock.now()` delta > `frameBudget` | `{ elapsed, budget, state }` |

### Environment — `canAbort: false`

| Phase | When | Payload |
|---|---|---|
| `visibility` | `document.visibilitychange` | `{ hidden, state }` |
| `configchange` | `setConfig` changed a value | `{ key, value, oldValue, config }` |

### Error — `canAbort: false`

| Phase | When | Payload |
|---|---|---|
| `error` | Any handler threw (sync or async) | `{ error, phase, consecutive, async, stopped, state }` |

- `consecutive`: number of consecutive errors **in `phase`** (not global).
- `stopped`: `true` if `stop()` **will be called** as a result of this error.
- `async`: `true` for rejected promises; the current frame has already finished.

### Return Value Semantics

| Handler returns | Effect |
|---|---|
| `undefined` (default) | Continue normally. |
| `false` on `canAbort: true` phase | Abort the rest of the frame. The step that triggered the abort is consumed (for `update`: `frameDelta` is already subtracted, so the step will NOT be retried). |
| `false` on `canAbort: false` phase | **Ignored.** |
| `true` / other truthy values | Continue normally. |
| `Promise` | Rejection is routed through error policy **unless the phase is `'error'`**, in which case it's logged and swallowed. Cannot abort the current frame. |
| `throw` | Applies error policy. |

> **`return false` vs `return undefined` in `update`**: `return false` aborts the **entire frame** (remaining updates, draw, end, etc.). The step that triggered the abort **is consumed**. `return undefined` skips **only this handler** and lets the rest of the frame proceed normally.

---

## Error Handling

Every handler runs inside a `try/catch`. Failures go through `setErrorPolicy`:

```javascript
loop.setErrorPolicy(MainLoopX.ErrorPolicy.CONTINUE); // default
loop.setErrorPolicy(MainLoopX.ErrorPolicy.STOP);     // stop on first error
loop.setErrorPolicy(MainLoopX.ErrorPolicy.CONTINUE, { threshold: 20 }); // auto-stop after 20 consecutive
```

| Policy | Behavior |
|---|---|
| `CONTINUE` | Notify via `'error'` phase, keep running. |
| `STOP` | Notify via `'error'`, then `stop()`. |

**Threshold**: after `N` **consecutive errors in the same phase**, `stop()` is called regardless of policy. Counters are **per-phase** and independent. `threshold: 0` disables the threshold check.

**Loop guard**: the `'error'` phase is **never recursively dispatched**. Errors thrown inside an `'error'` handler are logged and swallowed.

`loop.errorState` returns a frozen object with `{ consecutive, lastFailedPhase, policy, threshold }` — it does **not** include per-phase counters.

---

## State Management

`loop.state` returns a **frozen shallow copy** of internal state. Treat as read-only.

```javascript
{
  elapsedTime,               // ms since last compensated timestamp
  frameDelta,                // ms pending simulation
  lastFrameTimeMs,
  lastTimestampCompensated,
  lastFpsUpdate,
  framesSinceLastFpsUpdate,
  numUpdateSteps,            // updates run in current frame
  fps,                       // EMA frames per second (float)
  panic,                     // true if last frame hit maxUpdateSteps
  frameStartTime,            // clock.now() at the start of the frame
  lastUpdateTime,            // clock.now() right after the last update
}
```

`frameStartTime` and `lastUpdateTime` expose the two timestamps needed by external profilers.

### Resetting State

Three methods reset different parts of the internal state. None of them changes the lifecycle or emits an event.

| Method | Resets | When to use |
|---|---|---|
| `resetFrameDelta()` | `frameDelta = 0` only | Discard pending simulation time without touching timestamps. |
| `resetTiming()` | All timing fields, **anchored to `clock.now()`** | The clock jumped: tab was hidden without `pauseOnHidden`, device woke from sleep, level was loaded. |
| `resetFPS()` | `fps = 0`, sample counters, `lastFpsUpdate = now` | Wipe the FPS readout (e.g., after a session reset). |

> **Note:** `stop()` also resets timing, but it anchors the timestamps to **`0`**, not to the current time. Use `resetTiming()` if you want to keep the loop running after discarding stale timing data.

```javascript
// Snap after a teleport — discard pending time only:
player.teleport(0, 0);
loop.resetFrameDelta();

// Tab was hidden without pauseOnHidden, clock jumped:
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && loop.isRunning) {
    loop.resetTiming();
  }
});

// Session reset — fresh FPS readout:
session.reset();
loop.resetFPS();
```

---

## Time Sources

MainLoopX uses **two** time sources:

- **The scheduler's timestamp** — delivered to `schedule(callback)` and passed to `#animate`. Used for simulation timing (`elapsedTime`, `frameDelta`, FPS sampling, FPS cap compensation).
- **`clock.now()`** — used for operations independent of the animation frame: `start` / `pause` / `resume` anchors, `resetTiming` / `resetFPS`, `frameBudget` measurement, `frameStartTime` / `lastUpdateTime`.

### Contract

The two sources **must**:

1. **Share the same time origin** — scheduler timestamp and `clock.now()` values must be on the same base.
2. **Be monotonically increasing** — each successive value must be `>=` the previous one.
3. **Be in milliseconds**.

### Defaults

The default scheduler uses `globalThis.requestAnimationFrame` and the default clock uses `performance.now()`. Both are on the same `DOMHighResTimeStamp` base and both are monotonic — the contract holds automatically.

### Custom Scheduler or Clock

If you inject a custom scheduler or clock, **you are responsible for the contract**.

Common pitfalls:

- **Mixing bases** (e.g., `Date.now()` vs `performance.now()`).
- **A scheduler that doesn't pass a timestamp** → `timestamp` is `undefined`, `elapsedTime` becomes `NaN`.
- **A non-monotonic clock** (`Date.now()` after NTP correction).
- **Units mismatch** (seconds vs milliseconds).

### Validation

`MainLoopX` performs two checks:

1. **At construction** — `clock.now()` is called once and must return a finite number.
2. **On the first frame** — scheduler timestamp is compared with `clock.now()`. If they differ by more than 1 second, a `console.warn` is emitted.

### Testing with Virtual Time

```javascript
let fakeTime = 0;
const loop = new MainLoopX({
  scheduler: {
    schedule: (cb) => { nextCb = () => cb(fakeTime); return 1; },
    cancel: () => { nextCb = null; },
  },
  clock: { now: () => fakeTime },
});

loop.start();
fakeTime = 16.67;
nextCb(); // #animate(16.67), clock.now() = 16.67, elapsedTime ≈ 16.67
```

---

## Scheduler and Clock

The loop uses `globalThis.requestAnimationFrame` by default. Inject a custom scheduler for tests, Workers, or non-browser environments:

```javascript
const loop = new MainLoopX({
  scheduler: {
    schedule: (cb) => { /* call cb(timestamp) manually */ },
    cancel: () => { /* cancel pending callback */ },
  },
});
```

The scheduler must implement two methods: `schedule(callback)` and `cancel()`.

`clock.now()` must return a finite number in milliseconds, monotonically increasing, on the same time base as the scheduler's timestamp.

---

## API Reference

### Constructor

```javascript
new MainLoopX({ scheduler?, config?, clock? })
```

`clock` is also accepted as an optional constructor option (used internally and for testing).

### Methods

| Method | Returns | Description |
|---|---|---|
| `on(phase, handler)` | `this` | Register a handler for a phase. |
| `off(phase, handler)` | `this` | Unregister a handler. |
| `once(phase, handler)` | `this` | Register a handler that auto-unregisters after its first invocation. |
| `clearListeners([phase])` | `this` | Remove all handlers for a phase, or for **all** phases when called with no argument. Throws `TypeError` if `phase` is unknown. |
| `setConfig(key, value)` | `this` | Set a validated config value. Emits `configchange`. |
| `setMaxFPS(fps)` | `this` | Shorthand for `setConfig('frameDelay', 1000 / fps)`. |
| `setErrorPolicy(policy, { threshold })` | `this` | Configure error handling. |
| `start()` | `this` | Start or resume. |
| `pause()` | `this` | Pause, preserving state. |
| `resume()` | `this` | Resume, compensating paused time. |
| `stop()` | `this` | Stop and reset to `idle`. Timing resets to `0`. |
| `destroy()` | `this` | Permanent teardown. Idempotent. |
| `resetFrameDelta()` | `this` | Zero out pending simulation time. |
| `resetTiming()` | `this` | Reset all timing state, anchored to `clock.now()`. Lifecycle unchanged. |
| `resetFPS()` | `this` | Zero the FPS EMA and its sample counters. |
| `resetUser()` | `this` | Dispatch the `'reset'` phase. |

### Getters

| Getter | Type | Description |
|---|---|---|
| `config` | `object` | Shallow copy of current config. |
| `lifecycle` | `'idle' \| 'running' \| 'paused'` | Current state. |
| `isRunning` | `boolean` | `lifecycle === 'running'`. |
| `isPaused` | `boolean` | `lifecycle === 'paused'`. |
| `isIdle` | `boolean` | `lifecycle === 'idle'`. |
| `FPS` | `number` | Current EMA frames per second. |
| `state` | `object` | Shallow copy of internal state. |
| `errorState` | `object` | `{ consecutive, lastFailedPhase, policy, threshold }`. |
| `timeScale` | `number` | Getter/setter for `config.timeScale`. |

### Statics

| Static | Value |
|---|---|
| `MainLoopX.VERSION` | `'2.0.0'` |
| `MainLoopX.Lifecycle` | `{ IDLE, RUNNING, PAUSED }` |
| `MainLoopX.ErrorPolicy` | `{ CONTINUE, STOP }` |

---

## Examples

### Pause/Resume with Keyboard

```javascript
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    if (loop.isRunning) loop.pause();
    else if (loop.isPaused) loop.resume();
  }
});
```

### Adaptive Quality

```javascript
const loop = new MainLoopX({
  config: { frameBudget: 16, maxUpdateSteps: 120 },
})
  .on('update', ({ timeStep }) => physics.step(timeStep))
  .on('draw', ({ alpha }) => renderer.draw(alpha))
  .on('panic', () => quality.degrade())
  .on('catchup', () => quality.restore())
  .on('slowframe', ({ elapsed, budget }) =>
    console.warn(`slow frame: ${elapsed.toFixed(1)}ms > ${budget}ms`)
  )
  .setMaxFPS(60)
  .start();
```

### Error Telemetry

```javascript
loop
  .on('error', ({ phase, error, consecutive, async, stopped }) => {
    telemetry.report(error, { phase, consecutive, async, stopped });
  })
  .setErrorPolicy(MainLoopX.ErrorPolicy.CONTINUE, { threshold: 20 });
```

### Abort a Frame

`return false` from any `canAbort: true` phase aborts the rest of the frame:

```javascript
loop.on('update', ({ timeStep, state }) => {
  if (state.numUpdateSteps > 100) return false; // stop simulating this frame
  physics.step(timeStep);
});
```

### Changing Speed at Runtime

```javascript
// 2× speed
loop.setConfig('simulationTimeStep', 1000 / 120);
loop.setConfig('timeStep', 1000 / 120);

// Back to normal
loop.setConfig('simulationTimeStep', 1000 / 60);
loop.setConfig('timeStep', 1000 / 60);
```

> ⚠️ Changing `simulationTimeStep` mid-frame leaves the accumulator unchanged, so the next frame's `alpha` may be slightly off. Call `resetFrameDelta()` after the change if you need exact interpolation on the next frame.

### Testing Without rAF

```javascript
let nextCallback = null;
const loop = new MainLoopX({
  scheduler: {
    schedule: (cb) => { nextCallback = cb; return 1; },
    cancel: () => { nextCallback = null; },
  },
});

loop.start();
nextCallback(performance.now()); // drive one frame manually
```

---

## Migration from v1.x

v2.0 is **not backward compatible**.

| v1.x | v2.0 |
|---|---|
| `window.MainLoopX` global | `import { MainLoopX } from './MainLoopX.js'` |
| Singleton | `new MainLoopX()` per instance |
| `MainLoopX.update = fn` | `loop.on('update', fn)` |
| `MainLoopX.draw = fn` | `loop.on('draw', fn)` |
| `MainLoopX.begin = fn` | `loop.on('begin', fn)` |
| `MainLoopX.raw = fn` | `loop.on('raw', fn)` |
| `MainLoopX.end = fn` | `loop.on('end', fn)` |
| `MainLoopX.reset = fn` | `loop.on('reset', fn)` |
| `MainLoopX.dev.maxFPS = 60` | `loop.setMaxFPS(60)` |
| `MainLoopX.dev.speed = 120` | `loop.setConfig('timeStep', 1000 / 120)` |
| `MainLoopX.dev.steps = 120` | `loop.setConfig('simulationTimeStep', 1000 / 120)` |
| `MainLoopX.advanced.timeStep = v` | `loop.setConfig('timeStep', v)` |
| `MainLoopX.advanced.simulationTimestep = v` | `loop.setConfig('simulationTimeStep', v)` |
| `MainLoopX.advanced.maxUpdateSteps = v` | `loop.setConfig('maxUpdateSteps', v)` |
| `MainLoopX.advanced.fpsAlpha = v` | `loop.setConfig('fpsAlpha', v)` |
| `MainLoopX.advanced.fpsUpdateInterval = v` | `loop.setConfig('fpsUpdateInterval', v)` |
| `MainLoopX.stop()` (actually pause) | `loop.pause()` (preserves) or `loop.stop()` (resets) |
| `MainLoopX.start()` | `loop.start()` |
| `MainLoopX.isRunning` | `loop.isRunning` |
| Hook signature `update(dt)` | Payload `update({ timeStep, state })` |
| Hook signature `draw(alpha)` | Payload `draw({ alpha, state })` |
| Hook signature `raw(fps, panic, ts, delta, …)` | Payload `raw({ timestamp, state })` |
| `resetDefaultValues()` | Not available; construct a new instance with defaults |
| `resetUser()` | `loop.resetUser()` |

### Behavior Changes to Be Aware Of

- **`stop()` semantics changed**: v1.x `stop()` behaved like a pause (preserved state). In v2.0, `stop()` **resets** timing to `0` and returns to `idle`. Use `pause()` if you want to preserve state.
- **Hooks are registered via `on()`**, not by assigning to properties.
- **Invalid config throws** rather than being silently accepted.
- **`raw` payload is now an object** with `{ timestamp, state }`, not 8 positional arguments.

---

## License

[MIT](https://github.com/erovas/MainLoopX.js/blob/main/LICENSE)

**Compatibility**: All modern browsers, plus Node.js and Web Workers via a custom `Scheduler`.  
**Dependencies**: None.