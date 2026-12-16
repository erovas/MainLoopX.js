// ============================================================================
// MainLoopX.js — Demo visual completa (v2.0.0)
// ----------------------------------------------------------------------------
// Esta demo explica, con efectos visuales observables, qué hace cada parámetro
// de configuración y cada método público de MainLoopX, tanto por separado como
// en combinación.
//
// Organización:
//   1. Escena: sistema de partículas orbitando (se dibuja con interpolación).
//   2. Controles: sliders que llaman a setConfig() / setMaxFPS() / timeScale.
//   3. Telemetría: panel con state, FPS, alpha, frameDelta, numUpdateSteps.
//   4. Log: consola visual de eventos (fps, panic, catchup, slowframe, ...).
//   5. Lifecycle: botones start / pause / resume / stop / destroy.
//   6. "Simular bloqueo": bucle ocupado que congela el hilo principal para
//      demostrar el comportamiento de maxUpdateSteps, maxFrameDelta y panic.
// ============================================================================

import { MainLoopX } from './MainLoopX.js';

// ---------------------------------------------------------------------------
// 1. CREACIÓN DEL LOOP CON CONFIGURACIÓN INICIAL
// ---------------------------------------------------------------------------
// Cada clave de `config` tiene un efecto visual concreto. Los valores iniciales
// están elegidos para que la escena sea suave y responda bien a los sliders.
//
//   simulationTimeStep : ms de simulación por paso fijo. Cuanto más pequeño,
//                        más pasos por segundo y movimiento más "fino", pero
//                        más CPU. Controla la resolución temporal de la física.
//   timeStep           : dt que recibe cada handler de `update`. Independiente
//                        del paso de simulación; si lo cambias sin cambiar
//                        simulationTimeStep, cambias la velocidad aparente de
//                        la simulación sin cambiar el número de pasos.
//   frameDelay         : ms mínimos entre frames renderizados. Es el límite de
//                        FPS. 0 = sin límite (se renderiza cada rAF).
//   maxFrameDelta      : ms máximos de delta que se acumulan por frame. Evita
//                        que un frame lento "arrastre" demasiada simulación.
//   maxUpdateSteps     : número máximo de pasos de simulación por frame antes
//                        de declarar `panic` y descartar el delta restante.
//   frameBudget        : presupuesto en ms para emitir `slowframe`. 0 = off.
//   fpsUpdateInterval  : cada cuántos ms se recalcula la EMA de FPS.
//   fpsAlpha           : peso de la nueva muestra en la EMA (0..1). Cerca de 1
//                        = FPS más reactivo; cerca de 0 = FPS más suavizado.
//   timeScale          : multiplicador global de velocidad de simulación.
//                        1 = normal, 2 = el doble de pasos por segundo,
//                        0 = simulación congelada (alpha = 0, render sigue).
//   pauseOnHidden      : auto-pausa/reanudación al cambiar de pestaña.
//
const loop = new MainLoopX({
    config: {
        simulationTimeStep: 1000 / 60,   // 16.67 ms por paso → ~60 pasos/seg
        timeStep: 1000 / 60,             // dt entregado a update (en ms)
        frameDelay: 1000 / 60,           // ~60 FPS de render
        maxFrameDelta: 250,              // cap de 250 ms por frame
        maxUpdateSteps: 240,             // techo anti "spiral of death"
        frameBudget: 0,                  // slowframe desactivado por defecto
        fpsUpdateInterval: 1000,         // 1 muestra de FPS por segundo
        fpsAlpha: 0.9,                   // EMA bastante reactiva
        timeScale: 1,
        pauseOnHidden: true,
    },
});

// ---------------------------------------------------------------------------
// 2. ESCENA: PARTÍCULAS ORBITANDO CON INTERPOLACIÓN
// ---------------------------------------------------------------------------
// La escena usa el patrón clásico de MainLoopX:
//   - update({ timeStep }) avanza la simulación en pasos fijos.
//   - draw({ alpha }) dibuja interpolando entre el estado anterior y el actual.
//
// `alpha` ∈ [0, 1) es la fracción del siguiente paso de simulación ya
// transcurrida. Se usa para interpolar posiciones y evitar stuttering cuando
// la frecuencia de render no coincide con la de simulación.
//
// Cada partícula guarda su posición actual (x, y) y su posición anterior
// (lastX, lastY). En draw se mezclan con alpha.
// ---------------------------------------------------------------------------

const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d');

// Tamaño responsive básico
function resizeCanvas() {
  canvas.width = canvas.clientWidth * devicePixelRatio;
  canvas.height = canvas.clientHeight * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

// Partículas: órbitas concéntricas con velocidades angulares distintas.
// La velocidad angular se expresa en radianes por milisegundo de simulación.
// Cambiar `simulationTimeStep` o `timeStep` cambia cuánto avanzan por frame;
// cambiar `timeScale` multiplica el número de pasos por frame.
const CENTER = { x: 0, y: 0 };
const particles = [];

function createParticle(orbitRadius, angularSpeed, radius, hue) {
  return {
    orbitRadius,
    angularSpeed,       // rad / ms de simulación
    radius,
    hue,
    theta: Math.random() * Math.PI * 2,
    lastTheta: 0,
    lastX: 0,
    lastY: 0,
  };
}

// 5 órbitas con velocidades crecientes hacia el exterior
for (let i = 0; i < 5; i++) {
  particles.push(
    createParticle(
      60 + i * 55,                    // radio de órbita
      0.00018 + i * 0.00007,          // velocidad angular (rad/ms)
      4 + i * 1.8,                    // radio visual
      200 + i * 25                    // hue
    )
  );
}

// Inicializa posiciones
function initParticles() {
  CENTER.x = canvas.clientWidth / 2;
  CENTER.y = canvas.clientHeight / 2;
  for (const p of particles) {
    p.lastX = CENTER.x + Math.cos(p.theta) * p.orbitRadius;
    p.lastY = CENTER.y + Math.sin(p.theta) * p.orbitRadius;
    p.lastTheta = p.theta;
  }
}
initParticles();
window.addEventListener('resize', initParticles);

// ---------------------------------------------------------------------------
// 3. HANDLERS DEL LOOP
// ---------------------------------------------------------------------------

// `update` se ejecuta una vez por paso de simulación fijo.
// `timeStep` es el dt configurado (en ms). Aquí lo usamos para avanzar theta.
// Si cambias timeStep, cambia cuánto avanza cada partícula por paso; si cambias
// simulationTimeStep, cambia cuántos pasos hay por segundo. El producto de
// ambos (y timeScale) determina la velocidad angular efectiva.
loop.on('update', ({ timeStep }) => {
    for (const p of particles) {
        p.lastTheta = p.theta;
        p.lastX = CENTER.x + Math.cos(p.theta) * p.orbitRadius;
        p.lastY = CENTER.y + Math.sin(p.theta) * p.orbitRadius;

        p.theta += p.angularSpeed * timeStep;

        p.lastX = CENTER.x + Math.cos(p.lastTheta) * p.orbitRadius;
        p.lastY = CENTER.y + Math.sin(p.lastTheta) * p.orbitRadius;
    }
});

// `draw` se ejecuta después de la simulación, una vez por frame renderizado.
// `alpha` permite interpolar entre lastX/lastY y x/y.
// Si frameDelay limita los FPS, draw se llama menos veces; la simulación sigue
// avanzando en update, y alpha refleja cuánto del siguiente paso ha pasado.
loop.on('draw', ({ alpha }) => {
    // Fondo con estela ligera para visualizar el movimiento
    ctx.fillStyle = 'rgba(10, 12, 20, 0.25)';
    ctx.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);

    for (const p of particles) {
        // Interpolación lineal entre la posición anterior y la actual
        const x = p.lastX + (p.x - p.lastX) * alpha;
        const y = p.lastY + (p.y - p.lastY) * alpha;

        // Guardamos x/y actuales para la siguiente interpolación
        p.x = CENTER.x + Math.cos(p.theta) * p.orbitRadius;
        p.y = CENTER.y + Math.sin(p.theta) * p.orbitRadius;

        // Dibujo: punto con glow y estela corta
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, p.radius * 3);
        gradient.addColorStop(0, `hsla(${p.hue}, 90%, 65%, 0.9)`);
        gradient.addColorStop(1, `hsla(${p.hue}, 90%, 50%, 0)`);
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(x, y, p.radius * 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `hsl(${p.hue}, 90%, 75%)`;
        ctx.beginPath();
        ctx.arc(x, y, p.radius, 0, Math.PI * 2);
        ctx.fill();
    }

    // Centro
    ctx.fillStyle = 'rgba(255, 220, 120, 0.9)';
    ctx.beginPath();
    ctx.arc(CENTER.x, CENTER.y, 8, 0, Math.PI * 2);
    ctx.fill();
});

// ---------------------------------------------------------------------------
// 4. TELEMETRÍA: state, FPS y eventos
// ---------------------------------------------------------------------------

const telemetryEl = document.getElementById('telemetry');
const logEl = document.getElementById('eventlog');

// `fps` se emite cada fpsUpdateInterval ms con la EMA calculada.
// fpsAlpha controla cuánto pesa la última muestra:
//   - fpsAlpha = 0.9 → la EMA sigue casi instantáneamente al FPS real.
//   - fpsAlpha = 0.1 → la EMA es muy suave y tarda en reflejar cambios.
loop.on('fps', ({ fps }) => {
    document.getElementById('fps-value').textContent = fps.toFixed(1);
});

// `panic` se emite cuando numUpdateSteps alcanza maxUpdateSteps y aún queda
// frameDelta pendiente. Visualmente: la simulación "salta" o pierde tiempo.
// El payload incluye frameDelta (crudo) y numUpdateSteps.
loop.on('panic', ({ frameDelta, numUpdateSteps }) => {
    addLog(`⚠️ panic — frameDelta=${frameDelta.toFixed(1)}ms, steps=${numUpdateSteps}`, 'panic');
});

// `catchup` se emite en el primer frame no-panicking después de uno panicking.
// Útil para restaurar calidad o telemetría.
loop.on('catchup', () => {
    addLog('✅ catchup — el loop se recuperó del panic', 'catchup');
});

// `slowframe` solo se emite si frameBudget > 0 y el frame excede el presupuesto.
loop.on('slowframe', ({ elapsed, budget }) => {
    addLog(`🐢 slowframe — ${elapsed.toFixed(1)}ms > ${budget}ms`, 'slowframe');
});

// `configchange` se dispara cada vez que setConfig cambia un valor.
loop.on('configchange', ({ key, value, oldValue }) => {
    addLog(`🔧 config: ${key} ${oldValue} → ${value}`, 'config');
});

// `visibility` se emite en cada visibilitychange, independientemente de
// pauseOnHidden.
loop.on('visibility', ({ hidden }) => {
    addLog(`👁 visibility: hidden=${hidden}`, 'visibility');
});

// `error` captura cualquier excepción lanzada en handlers (sync o async).
// Con ErrorPolicy.CONTINUE el loop sigue; con STOP se detiene.
loop.on('error', ({ phase, error, consecutive, stopped }) => {
    addLog(`💥 error en "${phase}" (${consecutive} consecutivo)${stopped ? ' → STOP' : ''}: ${error.message}`, 'error');
});

// `firstframe` se emite una sola vez tras el primer `end` después de start().
loop.once('firstframe', () => {
    addLog('🚀 firstframe — primer frame completado', 'lifecycle');
});

// `start` / `pause` / `resume` / `stop` notifican transiciones de lifecycle.
loop.on('start', () => addLog('▶ start', 'lifecycle'));
loop.on('pause', () => addLog('⏸ pause', 'lifecycle'));
loop.on('resume', ({ pausedDuration }) => addLog(`⏯ resume (pausado ${pausedDuration.toFixed(0)}ms)`, 'lifecycle'));
loop.on('stop', () => addLog('⏹ stop', 'lifecycle'));

// Panel de telemetría actualizado en cada `end` (una vez por frame renderizado).
loop.on('end', ({ state }) => {
    const fps = loop.FPS;
    telemetryEl.innerHTML = `
        <div><span>lifecycle</span><b>${loop.lifecycle}</b></div>
        <div><span>FPS (EMA)</span><b>${fps.toFixed(1)}</b></div>
        <div><span>frameDelta</span><b>${state.frameDelta.toFixed(2)} ms</b></div>
        <div><span>numUpdateSteps</span><b>${state.numUpdateSteps}</b></div>
        <div><span>elapsedTime</span><b>${state.elapsedTime.toFixed(0)} ms</b></div>
        <div><span>panic</span><b>${state.panic}</b></div>
        `;
});

// ---------------------------------------------------------------------------
// 5. CONTROLES: sliders que modifican configuración en caliente
// ---------------------------------------------------------------------------
// Cada slider llama a setConfig() o a un método dedicado. Observa cómo cambia
// la escena y la telemetría al mover cada uno.
//
// Nota importante sobre combinaciones:
//   - frameDelay + timeScale: frameDelay limita el render; timeScale afecta
//     la simulación. Puedes tener 20 FPS de render pero simulación a 2x.
//   - simulationTimeStep + timeStep: simulationTimeStep es el paso fijo de
//     simulación; timeStep es el dt que recibe update. Si los desacoplas,
//     la velocidad aparente cambia aunque el número de pasos no.
//   - maxFrameDelta + maxUpdateSteps: maxFrameDelta limita cuánto delta se
//     acumula por frame; maxUpdateSteps limita cuántos pasos se ejecutan antes
//     de panic. Juntos determinan cuándo y cómo se descarta tiempo.
// ---------------------------------------------------------------------------

function bindSlider(id, valueId, onChange, format = (v) => v) {
    const input = document.getElementById(id);
    const label = document.getElementById(valueId);
    const update = () => {
        const val = parseFloat(input.value);
        label.textContent = format(val);
        onChange(val);
    };
    input.addEventListener('input', update);
    update();
}

// frameDelay: límite de FPS de render.
//   - 0 → sin límite (cada rAF).
//   - 1000/30 → ~30 FPS de render; la simulación sigue a 60 pasos/seg.
bindSlider('frameDelay', 'frameDelay-value', (v) => {
    loop.setConfig('frameDelay', v);
}, (v) => v === 0 ? 'sin límite' : `${(1000 / v).toFixed(0)} FPS`);

// simulationTimeStep: paso fijo de simulación.
//   - Más pequeño → más pasos por segundo, movimiento más fino.
//   - Más grande → menos pasos, movimiento más "grueso".
bindSlider('simStep', 'simStep-value', (v) => {
  loop.setConfig('simulationTimeStep', v);
}, (v) => `${(1000 / v).toFixed(0)} pasos/seg`);

// timeStep: dt que recibe update.
//   - Si lo aumentas sin tocar simulationTimeStep, cada paso avanza más
//     simulación → movimiento más rápido (misma frecuencia de pasos).
bindSlider('timeStep', 'timeStep-value', (v) => {
  loop.setConfig('timeStep', v);
}, (v) => `${v.toFixed(1)} ms`);

// timeScale: multiplicador global de velocidad de simulación.
//   - 0 → simulación congelada (alpha = 0), render continúa.
//   - 2 → el doble de pasos por segundo (mismo timeStep).
bindSlider('timeScale', 'timeScale-value', (v) => {
  loop.timeScale = v; // setter que delega en setConfig('timeScale', v)
}, (v) => `${v.toFixed(2)}×`);

// maxFrameDelta: cap de delta por frame.
//   - Bajo → si un frame se cuelga, se descarta mucho tiempo; la simulación
//     puede "ralentizarse" visiblemente pero evita el spiral of death.
//   - Alto → se acumula más tiempo y se ejecutan más pasos de golpe.
bindSlider('maxFrameDelta', 'maxFrameDelta-value', (v) => {
  loop.setConfig('maxFrameDelta', v);
}, (v) => `${v.toFixed(0)} ms`);

// fpsAlpha: suavizado de la EMA de FPS.
//   - 0.9 → el contador de FPS reacciona rápido a cambios.
//   - 0.1 → el contador es muy perezoso.
bindSlider('fpsAlpha', 'fpsAlpha-value', (v) => {
  loop.setConfig('fpsAlpha', v);
}, (v) => v.toFixed(2));

// Botones de lifecycle
document.getElementById('btn-start').addEventListener('click', () => loop.start());
document.getElementById('btn-pause').addEventListener('click', () => loop.pause());
document.getElementById('btn-resume').addEventListener('click', () => loop.resume());
document.getElementById('btn-stop').addEventListener('click', () => loop.stop());

// Botón "Simular bloqueo": congela el hilo principal 300 ms.
// Esto hace que el siguiente frame tenga un rawDelta grande.
// Dependiendo de maxFrameDelta y maxUpdateSteps:
//   - Si el delta capeado supera maxUpdateSteps * simulationTimeStep,
//     se dispara `panic` y se descarta el resto.
//   - Si no, se ejecutan varios updates de golpe y luego `draw` con alpha
//     correspondiente.
document.getElementById('btn-jank').addEventListener('click', () => {
    addLog('🧊 Bloqueando hilo principal 300ms…', 'jank');
    const end = performance.now() + 300;
    while (performance.now() < end) {
        // busy wait intencional
    }
});

// ---------------------------------------------------------------------------
// 6. LOG VISUAL
// ---------------------------------------------------------------------------

function addLog(message, type = 'info') {
    const entry = document.createElement('div');
    entry.className = `log-entry log-${type}`;
    entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    logEl.prepend(entry);
    // Mantener solo los últimos 40 mensajes
    while (logEl.children.length > 40) 
        logEl.removeChild(logEl.lastChild);
}

// ---------------------------------------------------------------------------
// 7. ARRANQUE
// ---------------------------------------------------------------------------
loop.start();
addLog('Demo iniciada. Mueve los sliders y observa el canvas + telemetría.', 'info');