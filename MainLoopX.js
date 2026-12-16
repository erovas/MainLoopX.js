// MainLoopX.js — v2.0

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG = Object.freeze({
    simulationTimeStep: 1000 / 60,  // ms por paso de simulación
    timeStep:           1000 / 60,  // dt entregado a 'update'
    frameDelay:         1000 / 60,  // ms entre frames renderizados (FPS cap)
    fpsUpdateInterval:  1000,       // ms entre muestras de FPS
    fpsAlpha:           0.9,        // peso EMA del FPS (0..1)
    maxUpdateSteps:     240,        // techo anti "spiral of death"
    frameBudget:        0,          // ms; 0 = 'slowframe' desactivado
    pauseOnHidden:      false,      // auto pause/resume en visibilitychange
    timeScale:          1,          // velocidad global de simulación; 0 = pausa
    maxFrameDelta:      250,        // ms; 0 = sin cap. Limita el delta que entra al acumulador por frame
});

const VALIDATORS = {
    simulationTimeStep: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
    timeStep:           (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
    frameDelay:         (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
    fpsUpdateInterval:  (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
    fpsAlpha:           (v) => typeof v === 'number' && v >= 0 && v <= 1,
    maxUpdateSteps:     (v) => Number.isInteger(v) && v >= 1,
    frameBudget:        (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
    pauseOnHidden:      (v) => typeof v === 'boolean',
    timeScale:          (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
    maxFrameDelta:      (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
};

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

const Lifecycle = Object.freeze({
    IDLE:    'idle',
    RUNNING: 'running',
    PAUSED:  'paused',
});

const ErrorPolicy = Object.freeze({
    CONTINUE: 'continue',  // notifica y sigue
    STOP:     'stop',      // notifica y detiene el loop
});

// ---------------------------------------------------------------------------
// Fases de despacho
//   canAbort: true  → devolver false o lanzar aborta el frame actual.
//   canAbort: false → devolver false se ignora; lanzar aplica política de
//                     error (puede detener el loop), pero NO aborta el frame.
// ---------------------------------------------------------------------------

const PHASES = Object.freeze({
    // Frame (controlan el flujo)
    raw:          { canAbort: true  },
    begin:        { canAbort: true  },
    update:       { canAbort: true  },
    draw:         { canAbort: true  },
    end:          { canAbort: true  },
    // Ciclo de vida
    start:        { canAbort: false },
    pause:        { canAbort: false },
    resume:       { canAbort: false },
    stop:         { canAbort: false },
    destroy:      { canAbort: false },
    reset:        { canAbort: false },
    // Notificaciones de frame
    tick:         { canAbort: false },
    firstframe:   { canAbort: false },
    fps:          { canAbort: false },
    panic:        { canAbort: false },
    catchup:      { canAbort: false },
    slowframe:    { canAbort: false },
    // Entorno
    visibility:   { canAbort: false },
    configchange: { canAbort: false },
    // Errores
    error:        { canAbort: false },
});

// --------------------------------------------------------------------------- //

export class MainLoopX {

    //#region Statics

    static VERSION    = '2.0.0';
    static Lifecycle  = Lifecycle;
    static ErrorPolicy = ErrorPolicy;
    static #defaultScheduler() {
        const raf = globalThis.requestAnimationFrame?.bind(globalThis);
        const caf = globalThis.cancelAnimationFrame?.bind(globalThis);
        
        if (!raf || !caf) 
            throw new Error('No requestAnimationFrame/cancelAnimationFrame available; provide a scheduler.');
        
        let handle = null;
        
        return {
            schedule(cb) { 
                handle = raf(cb); 
                return handle; 
            },
            cancel() { 
                if (handle !== null) { 
                    caf(handle); 
                    handle = null; 
                } 
            },
        };
    }

    static #validateScheduler(s) {
        if (!s || typeof s.schedule !== 'function' || typeof s.cancel !== 'function') 
            throw new TypeError('scheduler must be an object with schedule(callback) and cancel() methods');
    }

    static #validateClock(c) {
        if (!c || typeof c.now !== 'function')
            throw new TypeError('clock must be an object with a now() method');
        
        let sample;
        try {
            sample = c.now();
        } catch (err) {
            throw new TypeError(`clock.now() threw: ${err.message}`, { cause: err });
        }
        if (typeof sample !== 'number' || !Number.isFinite(sample))
            throw new TypeError(`clock.now() must return a finite number, got: ${sample}`);
        
    }

    //#endregion

    // ------------------------------------------------------------------------- //

    //#region Properties

    #scheduler;
    #config       = { ...DEFAULT_CONFIG };
    #lifecycle    = Lifecycle.IDLE;
    #pausedAt     = 0;
    /** @type {Map<string, Set<Function>>} */
    #listeners    = new Map();

    #errorPolicy      = ErrorPolicy.CONTINUE;
    #errorThreshold   = 10;
    /** @type {Map<string, number>} */
    #errorCountsByPhase = new Map();
    /** @type {string} */
    #lastFailedPhase  = null;

    #boundAnimate = (ts) => this.#animate(ts);

    #autoPaused       = false;
    #firstFrameEmitted = false;
    #wasPanicking      = false;
    #destroyed         = false;
    #visibilityBound   = false;

    #state = {
        elapsedTime: 0,
        frameDelta: 0,
        lastFrameTimeMs: 0,
        lastTimestampCompensated: 0,
        lastFpsUpdate: 0,
        framesSinceLastFpsUpdate: 0,
        numUpdateSteps: 0,
        fps: 0,
        panic: false,
        frameStartTime: 0, 
        lastUpdateTime:  0,
    };

    /**
     * @type {{ now: () => number }}
     */
    #clock;
    #firstFrameValidated = false;

    //#endregion

    // ------------------------------------------------------------------------- //

    constructor({ scheduler, config, clock } = {}) {
        this.#scheduler = scheduler ?? MainLoopX.#defaultScheduler();
        MainLoopX.#validateScheduler(this.#scheduler);

        this.#clock = clock ?? { now: () => performance.now() };
        MainLoopX.#validateClock(this.#clock);

        if (config) for (const [k, v] of Object.entries(config)) 
            this.setConfig(k, v);
    }
    
    // ------------------------------------------------------------------------- //

    //#region Configuration

    get config() { return Object.freeze({ ...this.#config }); }

    setConfig(key, value) {
        this.#assertAlive('setConfig');

        if (!Object.hasOwn(DEFAULT_CONFIG, key)) 
            throw new Error(`Unknown config key: "${key}"`);

        const validator = VALIDATORS[key];
        if (typeof validator !== 'function' || !validator(value))
            throw new TypeError(`Invalid value for "${key}": ${value}`);

        const oldValue = this.#config[key];
        
        if (oldValue === value) 
            return this;

        this.#config[key] = value;
        this.#dispatch('configchange', { key, value, oldValue, config: this.config });
        return this;
    }

    setMaxFPS(fps) {
        if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0)
            throw new TypeError('maxFPS must be a finite number > 0');
        
        return this.setConfig('frameDelay', 1000 / fps);
    }

    setErrorPolicy(policy, { threshold = 10 } = {}) {
        this.#assertAlive('setErrorPolicy');

        if (!Object.values(ErrorPolicy).includes(policy))
            throw new TypeError(`Unknown error policy: "${policy}"`);
        
        if (!Number.isInteger(threshold) || threshold < 0)
            throw new TypeError(`threshold must be a non-negative integer (0 = disabled), got: ${threshold}`);

        this.#errorPolicy    = policy;
        this.#errorThreshold = threshold;
        return this;
    }

    //#endregion

    // ------------------------------------------------------------------------- //

    //#region Events

    /**
     * 
     * @param {string} phase 
     * @param {Function} handler 
     * @returns 
     */
    on(phase, handler) {
        this.#assertAlive('on');

        if (!Object.hasOwn(PHASES, phase)) 
            throw new TypeError(`Unknown phase: "${phase}"`);

        if (typeof handler !== 'function') 
            throw new TypeError('Handler must be a function');

        if (!this.#listeners.has(phase)) 
            this.#listeners.set(phase, new Set());

        this.#listeners.get(phase).add(handler);
        return this;
    }

    /**
     * 
     * @param {string} phase 
     * @param {Function} handler 
     * @returns 
     */
    off(phase, handler) {
        this.#listeners.get(phase)?.delete(handler);
        return this;
    }

    /**
     * 
     * @param {string} phase 
     * @param {Function} handler 
     * @returns 
     */
    once(phase, handler) {

        if (typeof handler !== 'function') 
            throw new TypeError('Handler must be a function');

        const wrapper = (payload) => {
            this.off(phase, wrapper);
            return handler(payload);
        };
        return this.on(phase, wrapper);
    }

    /**
     * 
     * @param {string} phase 
     * @returns 
     */
    clearListeners(phase) {
        this.#assertAlive();
        if (phase === undefined) {
            this.#listeners.clear();
            this.#errorCountsByPhase.clear();
            this.#lastFailedPhase = null;
        } else {
            if (!Object.hasOwn(PHASES, phase)) 
                throw new TypeError(`Unknown phase: "${phase}"`);
            this.#listeners.delete(phase);
            this.#errorCountsByPhase.delete(phase);
            if (this.#lastFailedPhase === phase) 
                this.#lastFailedPhase = null;
        }
        return this;
    }

    //#endregion

    // ------------------------------------------------------------------------- //

    //#region Life Cycle

    get lifecycle() { return this.#lifecycle; }
    get isRunning() { return this.#lifecycle === Lifecycle.RUNNING; }
    get isPaused()  { return this.#lifecycle === Lifecycle.PAUSED; }
    get isIdle()    { return this.#lifecycle === Lifecycle.IDLE; }
    get FPS()       { return this.#state.fps; }
    get state()     { return Object.freeze({ ...this.#state }); }
    get errorState() {
        return Object.freeze({
            consecutive:     this.#lastFailedPhase ? (this.#errorCountsByPhase.get(this.#lastFailedPhase) ?? 0) : 0,
            lastFailedPhase: this.#lastFailedPhase,
            policy:          this.#errorPolicy,
            threshold:       this.#errorThreshold,
        });
    }

    start() {
        this.#assertAlive('start');

        if (this.#lifecycle === Lifecycle.RUNNING) 
            return this;

        if (this.#lifecycle === Lifecycle.PAUSED) 
            return this.resume();

        const now = this.#clock.now();
        this.#resetTiming(now);
        this.#firstFrameEmitted = false;
        this.#autoPaused = false;
        this.#errorCountsByPhase.clear();
        this.#lastFailedPhase = null;
        this.#lifecycle = Lifecycle.RUNNING;
        this.#bindVisibility();
        this.#scheduleNext();
        this.#dispatch('start', { timestamp: now, state: this.#state });
        return this;
    }

    pause() {
        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return this;

        this.#scheduler.cancel();
        this.#pausedAt = this.#clock.now();
        this.#lifecycle = Lifecycle.PAUSED;
        this.#dispatch('pause', { timestamp: this.#pausedAt, state: this.#state });
        return this;
    }

    resume() {
        if (this.#lifecycle !== Lifecycle.PAUSED) 
            return this;

        this.#autoPaused = false;
        const now = this.#clock.now();
        const paused = now - this.#pausedAt;
        // Compensa el tiempo pausado: no debe acumularse como frameDelta.
        this.#state.lastFrameTimeMs          += paused;
        this.#state.lastTimestampCompensated += paused;
        this.#state.lastFpsUpdate            += paused;
        this.#lifecycle = Lifecycle.RUNNING;
        this.#scheduleNext();
        this.#dispatch('resume', {
            timestamp: now,
            pausedDuration: paused,
            state: this.#state,
        });
        return this;
    }

    stop() {
        if (this.#lifecycle === Lifecycle.IDLE) 
            return this;

        this.#scheduler.cancel();
        this.#resetTiming(0);
        this.#lifecycle = Lifecycle.IDLE;
        this.#autoPaused = false;
        this.#firstFrameEmitted = false;
        this.#firstFrameValidated = false;
        this.#unbindVisibility();
        this.#dispatch('stop', { state: this.#state });
        return this;
    }

    destroy() {
        if (this.#destroyed) 
            return this;

        this.#destroyed = true;
        if (this.#lifecycle !== Lifecycle.IDLE) 
            this.stop();

        this.#unbindVisibility();
        this.#dispatch('destroy', { state: this.#state });
        this.#listeners.clear();
        return this;
    }

    //#endregion

    // ------------------------------------------------------------------------- //

    //#region Utils

    resetFrameDelta() { 
        this.#assertAlive('resetFrameDelta');
        this.#state.frameDelta = 0; 
        return this; 
    }
    resetUser() { 
        this.#assertAlive('resetUser');
        this.#dispatch('reset', { state: this.#state }); 
        return this; 
    }

    resetTiming() {
        this.#assertAlive('resetTiming');
        this.#resetTiming(this.#clock.now());
        return this;
    }

    resetFPS() {
        this.#assertAlive('resetFPS');
        this.#state.fps = 0;
        this.#state.framesSinceLastFpsUpdate = 0;
        this.#state.lastFpsUpdate = this.#clock.now();
        return this;
    }

    get timeScale() { return this.#config.timeScale; }

    set timeScale(value) {
        this.setConfig('timeScale', value);
    }

    //#endregion

    // ------------------------------------------------------------------------- //

    //#region Internals

    #scheduleNext() { this.#scheduler.schedule(this.#boundAnimate); }

    /**
     * 
     * @param {Number} now 
     */
    #resetTiming(now) {
        const s = this.#state;
        s.elapsedTime = 0;
        s.frameDelta = 0;
        s.lastFrameTimeMs = now;
        s.lastTimestampCompensated = now;
        s.lastFpsUpdate = now;
        s.framesSinceLastFpsUpdate = 0;
        s.numUpdateSteps = 0;
        s.panic = false;
        s.frameStartTime = 0;
        s.lastUpdateTime = 0;
        this.#wasPanicking = false;
    }

    #bindVisibility() {
        if (this.#visibilityBound) 
            return;

        if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') 
            return;

        document.addEventListener('visibilitychange', this.#onVisibilityChange);
        this.#visibilityBound = true;
    }

    #unbindVisibility() {
        if (!this.#visibilityBound) 
            return;

        document.removeEventListener('visibilitychange', this.#onVisibilityChange);
        this.#visibilityBound = false;
    }

    #onVisibilityChange = () => {
        if (typeof document === 'undefined') 
            return;

        const hidden = document.hidden;
        if (this.#config.pauseOnHidden) {
            if (hidden && this.#lifecycle === Lifecycle.RUNNING) {
                this.pause();
                this.#autoPaused = true;
            } else if (!hidden && this.#autoPaused && this.#lifecycle === Lifecycle.PAUSED) {
                this.#autoPaused = false;
                this.resume();
            }
        }
        this.#dispatch('visibility', { hidden, state: this.#state });
    }

    /**
     * 
     * @param {string} phase 
     * @param {*} payload 
     * @returns 
     */
    #dispatch(phase, payload = {}) {
        const handlers = this.#listeners.get(phase);

        if (!handlers || handlers.size === 0) {
            // Fase sin handlers: si tenía contador pendiente, limpiar.
            if (phase !== 'error' && this.#errorCountsByPhase.has(phase)) {
                this.#errorCountsByPhase.delete(phase);
                if (this.#lastFailedPhase === phase) 
                    this.#lastFailedPhase = null;
            }
            return true;
        }

        payload = { ...payload };

        if (payload.state)
            payload.state = Object.freeze({ ...payload.state });

        Object.freeze(payload);

        const meta = PHASES[phase];
        let aborted = false;
        let errorInDispatch = false;
        let hasPendingAsync = false;
        const countAtDispatch = this.#errorCountsByPhase.get(phase) ?? 0;

        for (const handler of handlers) {
            try {
                const result = handler(payload);
                if (meta.canAbort && result === false) {
                    aborted = true;
                    break;
                }
                if (result && typeof result.then === 'function') {
                    hasPendingAsync = true;
                    Promise.resolve(result).then(
                        () => {
                            if (phase !== 'error' && (this.#errorCountsByPhase.get(phase) ?? 0) === countAtDispatch && this.#errorCountsByPhase.has(phase)) {
                                this.#errorCountsByPhase.delete(phase);
                                if (this.#lastFailedPhase === phase) 
                                    this.#lastFailedPhase = null;
                            }
                        },
                        (err) => {
                            if (phase === 'error') {
                                console.error(`[MainLoopX] async listener error in "error":`, err);
                                return;
                            }
                            this.#handleError(err, phase, true);
                        }
                    );
                }
            } catch (err) {
                // 'error' nunca se auto-despacha: evita recursión infinita.
                if (phase === 'error') {
                    console.error(`[MainLoopX] listener error in "error":`, err);
                    continue;
                }
                errorInDispatch = true;
                const cont = this.#handleError(err, phase, false);
                if (!cont && meta.canAbort) {
                    aborted = true;
                    break;
                }
            }
        }

        // Reset per-phase: si la fase que falló por última vez se ejecutó
        // completa y sin errores, la racha se rompe.
        if (!errorInDispatch && !hasPendingAsync && phase !== 'error' && this.#errorCountsByPhase.has(phase)) {
            this.#errorCountsByPhase.delete(phase);
            if (this.#lastFailedPhase === phase) 
                this.#lastFailedPhase = null;
        }

        return !aborted;
    }

    /**
     * 
     * @param {*} error 
     * @param {string} phase 
     * @param {boolean} isAsync 
     * @returns 
     */
    #handleError(error, phase, isAsync) {
        const count = (this.#errorCountsByPhase.get(phase) ?? 0) + 1;
        this.#errorCountsByPhase.set(phase, count);
        this.#lastFailedPhase = phase;

        const reached    = this.#errorThreshold > 0 && count >= this.#errorThreshold;
        const shouldStop = this.#errorPolicy === ErrorPolicy.STOP || reached;

        this.#dispatch('error', {
            error,
            phase,
            consecutive: count,
            async: isAsync,
            stopped: shouldStop,
            state: this.#state,
        });

        if (shouldStop) {
            console.error(`[MainLoopX] Stopping after ${count} consecutive error(s) in "${phase}":`, error);
            this.stop();
            return false;   // sync: abortar frame; async: valor descartado
        }

        return true;
    }

    /**
     * 
     * @param {Number} timestamp 
     * @returns 
     */
    #animate(timestamp) {
        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return;

        if (!this.#firstFrameValidated) {
            this.#firstFrameValidated = true;
            this.#validateTimestampBase(timestamp);
        }

        this.#scheduleNext();

        const s = this.#state;
        const cfg = this.#config;
        const scale = cfg.timeScale;
        const effectiveSimStep = scale > 0 ? cfg.simulationTimeStep / scale : Infinity;                                                           // ← timeScale
        const measureBudget = cfg.frameBudget > 0;
        const frameStart = this.#clock.now();
        s.frameStartTime = frameStart;
        s.elapsedTime = timestamp - s.lastTimestampCompensated;

        if (!this.#dispatch('raw', { timestamp, state: s })) 
            return;

        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return;

        this.#dispatch('tick', { timestamp, state: s });

        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return;

        if (scale === 0) 
            s.frameDelta = 0;

        // FPS cap: no simular ni acumular delta si no toca renderizar.
        if (s.elapsedTime < cfg.frameDelay) 
            return;

        // Si la simulación está pausada (scale === 0), descartar el acumulador.
        if (scale > 0) {
            const rawDelta = timestamp - s.lastFrameTimeMs;
            const cappedDelta = cfg.maxFrameDelta > 0 ? Math.min(rawDelta, cfg.maxFrameDelta) : rawDelta;
            s.frameDelta += cappedDelta;
        }

        s.lastFrameTimeMs = timestamp;
        s.lastTimestampCompensated = cfg.frameDelay > 0 ? timestamp - (s.elapsedTime % cfg.frameDelay) : timestamp;

        if (!this.#dispatch('begin', { timestamp, state: s })) 
            return;

        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return;

        const fpsElapsed = timestamp - s.lastFpsUpdate;
        
        if (fpsElapsed >= cfg.fpsUpdateInterval) {
            const instantFps = (s.framesSinceLastFpsUpdate * 1000) / fpsElapsed;
            s.fps = s.fps === 0 ? instantFps : cfg.fpsAlpha * instantFps + (1 - cfg.fpsAlpha) * s.fps;
            s.lastFpsUpdate = timestamp;
            s.framesSinceLastFpsUpdate = 0;
            this.#dispatch('fps', { fps: s.fps, state: s });
            if (this.#lifecycle !== Lifecycle.RUNNING) 
                return;
        }
        s.framesSinceLastFpsUpdate++;

        s.panic = false;
        s.numUpdateSteps = 0;
        while (s.frameDelta >= effectiveSimStep) {
            s.frameDelta -= effectiveSimStep;
            s.numUpdateSteps++;

            if (!this.#dispatch('update', { timeStep: cfg.timeStep, state: s })) 
                return;

            if (this.#lifecycle !== Lifecycle.RUNNING) 
                return;

            s.lastUpdateTime = this.#clock.now();
            
            if (s.numUpdateSteps >= cfg.maxUpdateSteps) {
                if (s.frameDelta >= effectiveSimStep) {
                    s.panic = true;
                    this.#wasPanicking = true;
                    this.#dispatch('panic', {
                        frameDelta: s.frameDelta,  // valor crudo, antes del descarte
                        numUpdateSteps: s.numUpdateSteps,
                        state: s,
                    });
                    if (this.#lifecycle !== Lifecycle.RUNNING) 
                        return;
                    s.frameDelta %= effectiveSimStep;
                }
                break;
            }
        }

        if (!s.panic && this.#wasPanicking) {
            this.#wasPanicking = false;
            this.#dispatch('catchup', { timestamp, state: s });
            if (this.#lifecycle !== Lifecycle.RUNNING) 
                return;
        }

        const alpha = scale > 0 ? s.frameDelta / effectiveSimStep : 0;

        if (!this.#dispatch('draw', { alpha, state: s })) 
            return;

        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return;

        if (!this.#dispatch('end', { timestamp, state: s })) 
            return;

        if (this.#lifecycle !== Lifecycle.RUNNING) 
            return;

        if (!this.#firstFrameEmitted) {
            this.#firstFrameEmitted = true;
            this.#dispatch('firstframe', { timestamp, state: s });
            if (this.#lifecycle !== Lifecycle.RUNNING) 
                return;
        }

        if (measureBudget) {
            const elapsed = this.#clock.now() - frameStart;
            if (elapsed > cfg.frameBudget)
                this.#dispatch('slowframe', { elapsed, budget: cfg.frameBudget, state: s });
        }
    }

    #assertAlive(method = '') {
        if (!this.#destroyed) 
            return;

        const detail = method ? ` (${method})` : '';
        throw new Error(`MainLoopX instance has been destroyed${detail}`);
    }

    #validateTimestampBase(timestamp) {
        if (typeof timestamp !== 'number' || !Number.isFinite(timestamp))
            throw new TypeError('Scheduler timestamp must be a finite number');
        
        const now = this.#clock.now();
        const diff = Math.abs(timestamp - now);

        if (diff > 1000) {
            console.warn(
                `[MainLoopX] Scheduler timestamp (${timestamp.toFixed(2)}) and ` +
                `clock.now() (${now.toFixed(2)}) differ by ${diff.toFixed(0)} ms. ` +
                `They must share the same time origin. ` +
                `The first frame may behave unpredictably (silent stall or panic). ` +
                `Fix: use the same base for both (e.g. performance.now()) ` +
                `or pass matching custom implementations.`
            );
        }
    }

    //#endregion

}