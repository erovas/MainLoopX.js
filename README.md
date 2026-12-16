# MainLoopX.js

A well-constructed main loop for JavaScript games and other animated or time-dependent applications.

**Version 2.0.0**

This is based on [MainLoop.js](https://github.com/IceCreamYou/MainLoop.js) with substantial improvements — most notably a **class-based, instanceable design**, a **unified event system**, and **real lifecycle semantics** (`pause` ≠ `stop`).

You can find tools for this library at [MainLoopX_tools](https://github.com/erovas/MainLoopX_tools).

---

## What's new in v2

- **Class-based, not singleton** — `new MainLoopX()` per instance; no global pollution.
- **Unified event system** — hooks and notifications are the same mechanism (`on(phase, handler)`); no more `.dev` / `.advanced` namespaces.
- **Explicit lifecycle** — `idle → running ⇄ paused → idle`, with proper `pause()`/`resume()`/`stop()`.
- **Real pause/resume** — `pause()` preserves state; `resume()` compensates for paused time (no `frameDelta` spike).
- **Error isolation** — every handler runs inside a `try/catch`; failures are routed through a configurable policy.
- **Injectable Scheduler** — testable without `requestAnimationFrame`; works in Workers.
- **Validated config** — `setConfig()` throws on invalid values; no silent failures.
- **20 observable phases** — `fps`, `panic`, `catchup`, `slowframe`, `visibility`, `configchange`, `error`, etc.

---

## Installation

`MainLoopX.js` is an ES module that exports a single class:

```javascript
import { MainLoopX } from './MainLoopX.js';
```

Via `<script>` (requires `type="module"`):

```html
<script type="module">
  import { MainLoopX } from './MainLoopX.js';

  const loop = new MainLoopX();
  loop.on('update', ({ timeStep }) => { /* ... */ });
  loop.start();
</script>
```

> ⚠️ The v1 global `window.MainLoopX` no longer exists. Use `import` or a bundler.

---

## Quick start

```javascript
import { MainLoopX } from './MainLoopX.js';

let x = 0;
const velocity = 100; // px per second

const loop = new MainLoopX()
  .on('update', ({ timeStep }) => { x += velocity * (timeStep / 1000); })
  .on('draw',   ({ alpha })    => { ctx.fillRect(x, 10, 10, 10); })
  .on('fps',    ({ fps })      => { hud.textContent = fps.toFixed(1); })
  .on('panic',  ()             => { quality.reduce(); })
  .start();
```

---

## Lifecycle

```
           start()                  pause()
   idle ──────────► running ◄────────────► paused
    ▲                  │                       │
    │  stop()          │                       │  resume()
    └──────────────────┘                       │
               ◄───────────────────────────────┘
```

| Method | Effect |
|--------|--------|
| `start()` | Starts from `idle`, or resumes from `paused`. **No-op if already running.** |
| `pause()` | Cancels rAF; **preserves state**. Resumable. |
| `resume()` | Resumes from `paused`, **compensating for paused time** so `frameDelta` doesn't accumulate. |
| `stop()` | Cancels rAF and **resets all timing**. Returns to `idle`. |
| `destroy()` | Permanent teardown; unbinds DOM listeners and clears all handlers. |

`loop.lifecycle` returns the current state (`'idle' | 'running' | 'paused'`). Convenience getters: `isRunning`, `isPaused`, `isIdle`.

> **Calling `stop()` / `pause()` from inside a handler** aborts the current
> frame immediately. No remaining phases run after the lifecycle transition:
> if you `pause()` in `update`, the rest of the `while`, `draw`, `end`,
> `firstframe` and `slowframe` are skipped. The loop state is what
> `pause()`/`stop()` left it in — no partial mutations leak into the next
> frame.
>
> Do not call `stop()` followed by `start()` inside the same handler: the
> in-flight frame is invalidated mid-way, and the remaining work will see the
> reset timing. Restart from outside the frame (e.g., from `setTimeout(0)`)
> or from a `pause`+`resume` cycle (which preserves the frame's timing).

---

## Configuration

Set at construction or via `setConfig(key, value)`. All values are validated; invalid values throw `TypeError`.

```javascript
const loop = new MainLoopX({
  config: {
    simulationTimeStep: 1000 / 120,  // ms per simulation step
    timeStep:           1000 / 120,  // dt passed to update()
    frameDelay:         1000 / 60,   // ms between rendered frames (FPS cap)
    fpsUpdateInterval:  1000,        // ms between FPS samples
    fpsAlpha:           0.9,         // EMA weight (0..1)
    maxUpdateSteps:     240,         // anti "spiral of death" cap
    frameBudget:        16,          // ms; emits 'slowframe' if exceeded
    pauseOnHidden:      true,        // auto-pause on tab visibility
    timeScale:          1,           // Global simulation speed multiplier; 0 = paused
    maxFrameDelta:      250,         // Max ms added to frameDelta per frame. 0 disables the cap.
  },
});
```

| Key | Default | Valid | Description |
|-----|---------|-------|-------------|
| `simulationTimeStep` | `1000/60` | `> 0` | Fixed simulation step (ms). |
| `timeStep` | `1000/60` | `> 0` | dt delivered to `update` handlers. |
| `frameDelay` | `1000/60` | `>= 0` | Min ms between rendered frames. `0` = uncapped. |
| `fpsUpdateInterval` | `1000` | `> 0` | ms between FPS EMA samples. |
| `fpsAlpha` | `0.9` | `0..1` | EMA smoothing weight. |
| `maxUpdateSteps` | `240` | int `>= 1` | Max `update` calls per frame before `panic`. |
| `frameBudget` | `0` | `>= 0` | Wall-clock budget (ms); `0` disables `slowframe`. |
| `pauseOnHidden` | `false` | boolean | Auto-pause/resume on `visibilitychange`. |
| `timeScale` | `1` | `>= 0` | Global simulation speed multiplier. `2` = 2× as many updates per second (same `timeStep` per update). `0` pauses simulation while rendering continues (`alpha = 0`). |
| `maxFrameDelta` | `250` | `>= 0` | Max ms added to `frameDelta` per frame. `0` disables the cap. Prevents a stalled/hidden tab from injecting seconds of catch-up work on resume. |

**Convenience**: `setMaxFPS(fps)` is shorthand for `setConfig('frameDelay', 1000 / fps)`.

Every successful `setConfig` call emits `configchange` with `{ key, value, oldValue, config }`. Reassigning the same value is a no-op (no event).

> **`maxFrameDelta` vs `maxUpdateSteps`**: `maxFrameDelta` caps **input** — how much real time enters the accumulator in a single frame. `maxUpdateSteps` caps **work** — how many `update` calls run in a single frame. They are orthogonal. With `maxFrameDelta: 250` and `maxUpdateSteps: 240`, a 5-second tab-hide injects 250 ms (~15 updates at 60 Hz) and dispatches no `panic`. Raise `maxUpdateSteps` above ~15 and you'd need a much larger budget to avoid `panic`; lower it below 15 and the same 250 ms cap triggers `panic`. Tune both together.

### Time scaling

`timeScale` multiplies the **update frequency** without changing `timeStep` —
each `update` still receives the same `dt`, but more or fewer of them run per
second:

- `timeScale = 2` → 2× speed (twice as many updates/sec, same `dt`)
- `timeScale = 0.5` → half speed
- `timeScale = 0` → simulation paused, rendering continues with `alpha = 0`

```javascript
loop.setConfig('timeScale', 0.5);   // slow-mo
loop.timeScale = 2;                 // 2× speed (if getter/setter is enabled)
loop.timeScale = 0;                 // pause simulation, keep rendering

### Handling a stalled tab

```javascript
const loop = new MainLoopX({
  config: {
    maxFrameDelta: 250,       // 5-second block → only 250ms enters the accumulator
    pauseOnHidden: true,      // bonus: pause when the tab is hidden
  },
});

---

## Phases (events)

`loop.on(phase, handler)` registers a handler. `loop.off(phase, handler)` removes it. **Multiple handlers per phase are allowed** (executed in insertion order — handler `A` that returns `false` aborts, and any subsequent handlers in that phase do not run).

```javascript
loop.on('fps', ({ fps }) => console.log(fps));
```

All payloads are frozen. Handlers cannot mutate `payload.timeStep`, `payload.alpha`, `payload.state`, etc. — this protects subsequent handlers in the same phase from seeing poisoned values. Use your own closure, a class field, or the loop's `on('configchange')` to communicate between handlers.

### Frame phases — `canAbort: true`

Returning `false` or throwing **aborts the rest of the frame**.

| Phase | When | Payload |
|-------|------|---------|
| `raw` | Every rAF, before FPS cap | `{ timestamp, state }` |
| `begin` | Frame that will simulate | `{ timestamp, state }` |
| `update` | Each simulation step | `{ timeStep, state }` |
| `draw` | After simulation, with interpolation | `{ alpha, state }` — `alpha ∈ [0, 1)` |
| `end` | End of frame | `{ timestamp, state }` |

> **`alpha` interpolation**: `alpha = frameDelta / simulationTimeStep`, always in `[0, 1)`. It represents the fraction of the next simulation step that has already elapsed, so a renderer can interpolate between the previous and current simulation states. `alpha` is guaranteed to be `< 1` even on `panic` frames — excess pending work is discarded after the panic event is dispatched (only the fractional remainder is kept) to break the spiral of death and keep interpolation valid.

> **No rollback**: aborting a frame via `return false` (or `pause()`/`stop()`
> from inside a handler) does not undo work already performed by earlier
> handlers in the same phase. Side effects (physics mutation, collision state,
> audio triggers) that already ran stay applied. The kernel's only guarantee is
> that **consumed simulation steps are not re-executed** on the next frame —
> it does not restore previous state.

### Lifecycle phases — `canAbort: false`

| Phase | When | Payload |
|-------|------|---------|
| `start` | Loop entered `running` | `{ timestamp, state }` |
| `pause` | Loop entered `paused` | `{ timestamp, state }` |
| `resume` | Loop entered `running` from `paused` | `{ timestamp, pausedDuration, state }` |
| `stop` | Loop returned to `idle` | `{ state }` |
| `destroy` | Instance torn down | `{ state }` |
| `reset` | Dispatched by `resetUser()` | `{ state }` |

### Frame notifications — `canAbort: false`

| Phase | When | Payload |
|-------|------|---------|
| `tick` | Every rAF (before FPS cap) | `{ timestamp, state }` |
| `firstframe` | First `end` after `start()` | `{ timestamp, state }` |
| `fps` | FPS EMA updated | `{ fps, state }` |
| `panic` | `maxUpdateSteps` reached **with simulation work still pending** | `{ frameDelta, numUpdateSteps, state }` |
| `catchup` | First non-panicking frame after a panicking one | `{ timestamp, state }` |
| `slowframe` | `performance.now()` delta > `frameBudget` | `{ elapsed, budget, state }` |

### Environment — `canAbort: false`

| Phase | When | Payload |
|-------|------|---------|
| `visibility` | `document.visibilitychange` | `{ hidden, state }` |
| `configchange` | `setConfig` changed a value | `{ key, value, oldValue, config }` |

### Error — `canAbort: false`

| Phase | When | Payload |
|-------|------|---------|
| `error` | Any handler threw (sync or async) | `{ error, phase, consecutive, async, stopped, state }` |

- `consecutive`: number of consecutive errors **in `phase`** (not global).
- `stopped`: `true` if `stop()` **will be called** as a result of this error
  (dispatched before `stop()` runs, so `loop.lifecycle` still reflects the
  pre-stop state during the `'error'` event).
- `async`: `true` for rejected promises; the current frame has already
  finished, so `stopped` is informational rather than an abort signal.

### Return value semantics

| Handler returns | Effect |
|-----------------|--------|
| `undefined` (default) | Continue normally. |
| `false` on `canAbort: true` phase | Abort the rest of the frame. The phase's current unit of work is considered consumed (for `update`: the step's `frameDelta` is already subtracted before dispatch, so the step will NOT be retried on the next frame). |
| `false` on `canAbort: false` phase | **Ignored.** |
| `true` / other truthy values | Continue normally. |
| `Promise` | Rejection is routed through error policy **unless the phase is `'error'`**, in which case it's logged and swallowed (loop guard). Cannot abort the current frame. |
| `throw` | Applies error policy (see below). |

> **`return false` vs `return undefined`** in `update`:
>
> - `return false` aborts the **entire frame** (remaining updates, draw, end, etc.). The step that triggered the abort **is consumed**: it will not be simulated again on the next frame. If a previous handler already ran (e.g., physics), that work is preserved and not duplicated.
> - `return undefined` (the default) skips **only this handler** and lets the rest of the frame proceed normally. Use this when you want to conditionally skip some logic without stalling the entire frame.
>
> If you want to skip physics without aborting the frame, return `undefined` — not `false`:
>
> ```javascript
> loop.on('update', () => {
>   if (skipPhysics) 
>     return;   // skip this handler, frame continues
>   physics.update();
> });
>
> loop.on('update', () => {
>   if (skipPhysics) 
>     return false;  // aborts draw/end too, and consumes the step anyway
>   physics.update();
> });
> ```

---

## Error handling

Every handler runs inside a `try/catch`. Failures go through `setErrorPolicy`:

```javascript
loop.setErrorPolicy(MainLoopX.ErrorPolicy.CONTINUE);                         // default
loop.setErrorPolicy(MainLoopX.ErrorPolicy.STOP);                             // stop on first error
loop.setErrorPolicy(MainLoopX.ErrorPolicy.CONTINUE, { threshold: 20 });      // auto-stop after 20 consecutive
```

| Policy | Behavior |
|--------|----------|
| `CONTINUE` | Notify via `'error'` phase, keep running. |
| `STOP` | Notify via `'error'`, then `stop()`. |

**Threshold**: after `N` **consecutive errors in the same phase**, `stop()` is
called regardless of policy. Counters are **per-phase** and independent: a
flaky `'fps'` handler does not accumulate against an `'update'` handler's
threshold. The counter for a phase resets when that phase later completes
without error, or when its last handler is removed. Use `loop.errorState.byPhase`
to inspect all counters at once.

**Loop guard**: the `'error'` phase is **never recursively dispatched**, whether
the offending handler throws synchronously or returns a rejected promise. In
both cases the error goes to `console.error` and is swallowed — it does not
increment the consecutive-error counter, does not re-emit `'error'`, and does
not stop the loop.

`loop.errorState` returns `{ consecutive, lastFailedPhase, byPhase, policy, threshold }`:
- `consecutive`: count for `lastFailedPhase` (or `0` if none).
- `byPhase`: `{ [phase]: count }` — full per-phase map.

---

## State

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
  frameStartTime,            // clock.now() at the start of #animate (this frame)
  lastUpdateTime,            // clock.now() right after the last update of this frame
}
```

`frameStartTime` and `lastUpdateTime` expose the two timestamps needed by
external profilers. They enable plugins to compute `frameTime` (total time
spent in `#animate`) and `updateTime` (time consumed by the `update` phase)
without monkey-patching the loop. Both are captured on every frame,
regardless of `frameBudget` — the `slowframe` event still fires only when
`frameBudget > 0` and the elapsed time exceeds it.

The internal state is never exposed mutable. Every event payload carries a
frozen snapshot of `state` at dispatch time, and the real state lives
exclusively inside `MainLoopX`. To reset parts of it, use the dedicated
methods below — never attempt to mutate `state`.

### Resetting state

Three methods reset different parts of the internal state. None of them
changes the lifecycle: a `running` loop keeps running, a `paused` loop keeps
being paused. None of them emits an event.

| Method | Resets | When to use |
|---|---|---|
| `resetFrameDelta()` | `frameDelta = 0` only | Discard pending simulation time without touching timestamps. Typical cases: teleport / "snap" after a discontinuous state change, or right after `setConfig('simulationTimeStep', ...)` when you need exact interpolation on the next frame. |
| `resetTiming()` | `elapsedTime`, `frameDelta`, all three timestamps (`lastFrameTimeMs`, `lastTimestampCompensated`, `lastFpsUpdate`), `numUpdateSteps`, `panic` | The clock jumped: the tab was hidden without `pauseOnHidden`, the device woke from sleep, a level was loaded, or the loop was driven by a different `Scheduler`. Prevents a large `frameDelta` spike and an immediate `panic` on the next frame. `fps` is left untouched. |
| `resetFPS()` | `fps = 0`, `framesSinceLastFpsUpdate = 0`, `lastFpsUpdate = now` | Wipe the FPS readout (e.g., after a session reset in a HUD). Purely cosmetic: the EMA restarts from zero on the next sample. |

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

> **Note**: `resetTiming()` captures `performance.now()` as the new reference.
> If you call it *inside* a handler while the loop is running, the current
> frame's timestamps and the `timestamp` argument received by the same frame
> will disagree by a few milliseconds. For exact control, call it between
> frames (e.g., from `setTimeout(0)`) or after `pause()`.

---

## Time sources

MainLoopX uses **two** time sources:

- The **scheduler's timestamp** — delivered to `schedule(callback)` and passed
  to `#animate`. Used for simulation timing (`elapsedTime`, `frameDelta`,
  FPS sampling, FPS cap compensation).
- **`clock.now()`** — used for operations that are independent of the animation
  frame: `start`/`pause`/`resume` anchors, `resetTiming`/`resetFPS`,
  `frameBudget` measurement, `frameStartTime`/`lastUpdateTime`.

### Contract

The two sources **must**:

1. **Share the same time origin** — `scheduler timestamp` and `clock.now()`
   values must be on the same base. If one returns `performance.now()`
   (milliseconds since page load) and the other returns `Date.now()`
   (milliseconds since the Unix epoch), `start()` and the first `#animate`
   disagree about the current time and the loop stalls.
2. **Be monotonically increasing** — each successive value must be `>=` the
   previous one. `performance.now()` and the `requestAnimationFrame` timestamp
   both satisfy this by spec. `Date.now()` can go backwards on NTP sync;
   avoid it, or use a monotonic wrapper.
3. **Be in milliseconds**. All internal calculations assume ms.

### Defaults satisfy the contract

`MainLoopX`'s default scheduler uses `globalThis.requestAnimationFrame` and
its default clock uses `performance.now()`. Both are on the same
`DOMHighResTimeStamp` base and both are monotonic — the contract holds
automatically.

### Custom scheduler or clock

If you inject a custom scheduler or a custom clock, **you are responsible for
the contract**. Common pitfalls:

- **Mixing bases.** Custom scheduler uses `Date.now()` but clock uses
  `performance.now()`, or vice versa → base mismatch.
- **A scheduler that doesn't pass a timestamp** (e.g. a `setInterval` wrapper
  calling `cb()` with no argument) → `timestamp` is `undefined`, `elapsedTime`
  becomes `NaN`.
- **A non-monotonic clock.** `Date.now()` after an NTP correction, or a custom
  clock that resets.
- **Units mismatch.** Scheduler timestamp in seconds but clock in milliseconds.

### Validation

`MainLoopX` performs two checks:

1. **At construction** — `clock.now()` is called once and must return a finite
   number. Non-finite values, thrown exceptions, or non-numeric returns throw
   `TypeError`.
2. **On the first frame** — `scheduler timestamp` is compared with
   `clock.now()`. If they differ by more than 1 second, a `console.warn` is
   emitted explaining the likely base mismatch. The loop continues, but the
   first frame's behavior may be unpredictable.

Monotonicity is **not** checked at runtime — it can only be validated reliably
by observing multiple samples over time, and violations usually surface as
negative `elapsedTime` values in `state`. If you suspect monotonicity issues,
monitor `loop.state.elapsedTime` for negative values.

### Testing with virtual time

When testing, use the **same fake-time source** for both:

```javascript
let fakeTime = 0;

const loop = new MainLoopX({
  scheduler: {
    schedule: (cb) => { nextCb = () => cb(fakeTime); return 1; },
    cancel:   () => { nextCb = null; },
  },
  clock: { now: () => fakeTime },
});

// Both sources share fakeTime — contract holds, no warnings.
loop.start();
fakeTime = 16.67;
nextCb();   // #animate(16.67), clock.now() = 16.67, elapsedTime ≈ 16.67
```

The two warnings above (base mismatch on first frame, finite number at
construction) will fire if you accidentally pass mismatched sources — use them
as your first debugging step.

## Scheduler

The loop uses `globalThis.requestAnimationFrame` by default. Inject a custom scheduler for tests, Workers, or non-browser environments:

```javascript
const loop = new MainLoopX({
  scheduler: {
    schedule: (cb) => { /* call cb(timestamp) manually */ },
    cancel:   () => { /* cancel pending callback */ },
  },
});
```

The scheduler must implement two methods: `schedule(callback)` and `cancel()`.

## Clock

`clock.now()` must return a finite number in milliseconds, monotonically increasing, on the same time base as the scheduler's timestamp. See **Time sources** for the full contract.

---

## API reference

### Constructor

```javascript
new MainLoopX({ scheduler?, config? })
```

### Methods

| Method | Returns | Description |
|--------|---------|-------------|
| `on(phase, handler)` | `this` | Register a handler for a phase. |
| `off(phase, handler)` | `this` | Unregister a handler. |
| `once(phase, handler)` | `this` | Register a handler that auto-unregisters after its first invocation. Delegates to `on()` after wrapping. |
| `clearListeners([phase])` | `this` | Remove all handlers for a phase, or for **all** phases when called with no argument. Also clears the per-phase error counter for affected phases. |
| `setConfig(key, value)` | `this` | Set a validated config value. Emits `configchange`. |
| `setMaxFPS(fps)` | `this` | Shorthand for `setConfig('frameDelay', 1000 / fps)`. |
| `setErrorPolicy(policy, { threshold })` | `this` | Configure error handling. |
| `start()` | `this` | Start or resume. |
| `pause()` | `this` | Pause, preserving state. |
| `resume()` | `this` | Resume, compensating paused time. |
| `stop()` | `this` | Stop and reset to `idle`. |
| `destroy()` | `this` | Permanent teardown. Idempotent. |
| `resetFrameDelta()` | `this` | Zero out pending simulation time. See [Resetting state](#resetting-state). |
| `resetTiming()` | `this` | Reset all timing state (elapsed time, delta, timestamps, panic). Lifecycle unchanged. |
| `resetFPS()` | `this` | Zero the FPS EMA and its sample counters. |
| `resetUser()` | `this` | Dispatch the `'reset'` phase. |

### Getters

| Getter | Type | Description |
|--------|------|-------------|
| `config` | `object` | Shallow copy of current config. |
| `lifecycle` | `'idle' \| 'running' \| 'paused'` | Current state. |
| `isRunning` | `boolean` | `lifecycle === 'running'`. |
| `isPaused` | `boolean` | `lifecycle === 'paused'`. |
| `isIdle` | `boolean` | `lifecycle === 'idle'`. |
| `FPS` | `number` | Current EMA frames per second. |
| `state` | `object` | Shallow copy of internal state. |
| `errorState` | `object` | `{ consecutive, lastFailedPhase, policy, threshold }`. |

### Statics

| Static | Value |
|--------|-------|
| `MainLoopX.VERSION` | `'2.0.0'` |
| `MainLoopX.Lifecycle` | `{ IDLE, RUNNING, PAUSED }` |
| `MainLoopX.ErrorPolicy` | `{ CONTINUE, STOP }` |

---

## Examples

### Pause/resume with keyboard

```javascript
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    if (loop.isRunning) loop.pause();
    else if (loop.isPaused) loop.resume();
  }
});
```

### Adaptive quality

```javascript
const loop = new MainLoopX({
  config: { frameBudget: 16, maxUpdateSteps: 120 },
})
  .on('update', ({ timeStep }) => physics.step(timeStep))
  .on('draw',   ({ alpha })    => renderer.draw(alpha))
  .on('panic',  ()             => quality.degrade())
  .on('catchup',()             => quality.restore())
  .on('slowframe', ({ elapsed, budget }) =>
    console.warn(`slow frame: ${elapsed.toFixed(1)}ms > ${budget}ms`))
  .setMaxFPS(60)
  .start();
```

### Error telemetry

```javascript
loop
  .on('error', ({ phase, error, consecutive, async, stopped }) => {
    telemetry.report(error, { phase, consecutive, async, stopped });
  })
  .setErrorPolicy(MainLoopX.ErrorPolicy.CONTINUE, { threshold: 20 });
```

### Abort a frame

`return false` from any `canAbort: true` phase aborts the rest of the frame:

```javascript
loop.on('update', ({ timeStep, state }) => {
  if (state.numUpdateSteps > 100) return false;  // stop simulating this frame
  physics.step(timeStep);
});
```

### Changing speed at runtime

```javascript
// 2× speed
loop.setConfig('simulationTimeStep', 1000 / 120);
loop.setConfig('timeStep',           1000 / 120);

// Back to normal
loop.setConfig('simulationTimeStep', 1000 / 60);
loop.setConfig('timeStep',           1000 / 60);
```

> ⚠️ Changing `simulationTimeStep` mid-frame leaves the accumulator unchanged, so the next frame's `alpha` may be slightly off. Call `loop.resetFrameDelta()` after the change if you need exact interpolation.

### Testing without rAF

```javascript
let nextCallback = null;

const loop = new MainLoopX({
  scheduler: {
    schedule: (cb) => { nextCallback = cb; return 1; },
    cancel:   () => { nextCallback = null; },
  },
});

loop.start();
nextCallback(performance.now());   // drive one frame manually
```

---

## Migration from v1.x

v2.0 is **not backward compatible**. Migration guide:

| v1.x | v2.0 |
|------|------|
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

### Behavior changes to be aware of

- **`stop()` semantics changed**: v1.x `stop()` behaved like a pause (preserved state). In v2.0, `stop()` **resets** timing and returns to `idle`. Use `pause()` if you want to preserve state.
- **Hooks are registered via `on()`**, not by assigning to properties. Multiple handlers per phase are now allowed; the old "assign to replace" model is gone. To replace a handler, call `off(phase, oldFn)` first.
- **Invalid config throws** rather than being silently accepted. This reveals bugs that v1.x hid.
- **`raw` payload is now an object** with `{ timestamp, state }`, not 8 positional arguments.

---

## Example

https://erovas.github.io/MainLoopX.js/

## Notes

- **License**: [MIT-licensed](https://github.com/erovas/MainLoopX.js/blob/main/LICENSE).
- **Compatibility**: All modern browsers, plus Node.js and Web Workers via a custom `Scheduler`
- **Dependencies**: None