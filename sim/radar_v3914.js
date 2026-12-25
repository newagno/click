/**
 * CryptoSnake Radar v3.9.14 Simulation Wrapper (sim/radar_v3914.js)
 * Automatically extracts the exact radar JS from src/snake/bot.py,
 * compiles it into a VM script, and emulates the control loop with:
 * - 60ms radar evaluation tick rate
 * - Latency queue (default 80ms)
 * - Python-side boost pulse (0.50s), emergency aborts, and adaptive cooldowns (0.75s / 2.0s / 3.5s)
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let cachedCompiledScript = null;
let cachedRadarCode = null;

function extractRadarSource(botPyPath) {
    if (cachedRadarCode) return cachedRadarCode;

    const fullPath = botPyPath || path.resolve(__dirname, '../src/snake/bot.py');
    const py = fs.readFileSync(fullPath, 'utf8');

    const marker = 'var jsT0 = performance.now();';
    const markerIdx = py.indexOf(marker);
    if (markerIdx === -1) {
        throw new Error(`Failed to find radar marker '${marker}' in ${fullPath}`);
    }

    const startIdx = py.lastIndexOf('safe_eval(sb, """', markerIdx);
    if (startIdx === -1) {
        throw new Error(`Failed to find safe_eval(sb, """ before marker in ${fullPath}`);
    }

    const returnIdx = py.indexOf('return (() => {', startIdx);
    if (returnIdx === -1) {
        throw new Error(`Failed to find 'return (() => {' in ${fullPath}`);
    }

    const endTripleQuote = py.indexOf('""")', markerIdx);
    if (endTripleQuote === -1) {
        throw new Error(`Failed to find '""")' after marker in ${fullPath}`);
    }

    const endFuncIdx = py.lastIndexOf('})()', endTripleQuote);
    if (endFuncIdx === -1) {
        throw new Error(`Failed to find '})()' before closing triple quotes in ${fullPath}`);
    }

    const radarCode = py.substring(returnIdx + 'return '.length, endFuncIdx + 4).trim();
    cachedRadarCode = radarCode;
    return radarCode;
}

function getCompiledRadarScript(botPyPath) {
    if (!cachedCompiledScript) {
        const source = extractRadarSource(botPyPath);
        cachedCompiledScript = new vm.Script('(' + source + ')', {
            filename: 'radar_v3914_eval.js'
        });
    }
    return cachedCompiledScript;
}

function createRadarController({ world, playerSnake, latencyMs = 80, radarIntervalMs = 60, botPyPath = null }) {
    const script = getCompiledRadarScript(botPyPath);
    const blackBox = [];
    const radarIntervalSec = Math.max(1, radarIntervalMs) / 1000;

    const context = {
        window: {
            __activeWorld: world,
            __mySnakeId: playerSnake.id,
            __blackBox: blackBox,
            __lastTickMs: 0,
            __engineKeysDumped: false,
            __actualBoost: false,
            __evadeLockUntil: 0,
            __evadeLockAngle: 0,
            __immD1Events: 0,
            __immD4Events: 0,
            __immD5Events: 0,
            __immD6Events: 0,
            __immD7Events: 0,
        },
        document: {
            querySelector: (sel) => {
                if (sel === '#cs-canvas') {
                    return {
                        width: 800,
                        height: 600,
                        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
                        hasAttribute: () => true,
                        setAttribute: () => {},
                        focus: () => {}
                    };
                }
                if (sel === '#cs-dead') return { hidden: playerSnake.alive };
                if (sel === '#cs-hud') return { hidden: false };
                if (sel === '#cs-hud-coins') return { innerText: String(Math.round(playerSnake.coins)) };
                if (sel === '#cs-hud-len') return { innerText: String(playerSnake.pts.length >> 1) };
                if (sel === '#cs-hud-kills') return { innerText: String(playerSnake.kills) };
                if (sel === '#cs-run-warning') return null;
                return null;
            }
        },
        performance: {
            now: () => world.time * 1000
        },
        Date: {
            now: () => Math.round(world.time * 1000)
        },
        Math: Math,
        console: console
    };

    vm.createContext(context);

    let nextRadarTime = 0;
    const latencySec = latencyMs / 1000;
    const latencyQueue = [];

    let boostActive = false;
    let boostStartTime = 0;
    let boostStartMass = playerSnake.mass;
    let boostCooldownUntil = 0;
    let lastDecision = null;

    return {
        update(dt) {
            // 1. Radar evaluation runs at configured interval of simulated game time
            if (world.time >= nextRadarTime) {
                nextRadarTime = world.time + radarIntervalSec;
                lastDecision = script.runInContext(context);

                const meMass = playerSnake.mass;
                const now = world.time;

                // 2. Python Boost Policy Emulation
                if (boostActive) {
                    const timeBoosting = now - boostStartTime;
                    let stopReason = null;
                    if (timeBoosting >= 0.50) {
                        stopReason = "таймаут імпульсу 0.50с";
                    } else if (lastDecision.raycast_danger >= 2 || (lastDecision.enemy_dist != null && lastDecision.enemy_dist < 210)) {
                        stopReason = "наближення ворога";
                    } else if (lastDecision.dist_center > lastDecision.safe_radius) {
                        stopReason = "наближення до стіни арени";
                    } else if (meMass < 18) {
                        stopReason = "захист мінімальної маси";
                    } else if (lastDecision.cluster_mass < 21 || lastDecision.cluster_dist < 35) {
                        stopReason = "кластер зібрано / ціль зникла";
                    }

                    if (stopReason) {
                        const massDiff = meMass - boostStartMass;
                        boostActive = false;
                        const cdSec = (massDiff > 0 && lastDecision.cluster_mass >= 60 && lastDecision.enemy_dist > 240)
                            ? 0.75
                            : (massDiff <= 0 ? 3.5 : 2.0);
                        boostCooldownUntil = now + cdSec;
                    }
                } else if (lastDecision.should_boost && now >= boostCooldownUntil) {
                    boostActive = true;
                    boostStartTime = now;
                    boostStartMass = meMass;
                }

                // Push new control command into latency FIFO queue
                latencyQueue.push({
                    applyAt: world.time + latencySec,
                    targetAngle: lastDecision.angle,
                    boost: boostActive
                });
            }

            // 3. Apply delayed controls when scheduled time is reached
            while (latencyQueue.length > 0 && latencyQueue[0].applyAt <= world.time) {
                const cmd = latencyQueue.shift();
                if (Number.isFinite(cmd.targetAngle)) {
                    playerSnake.target = cmd.targetAngle;
                }
                playerSnake.boost = cmd.boost;
                context.window.__actualBoost = cmd.boost;
            }
        },

        getDecision() {
            return lastDecision;
        },

        getBlackBox() {
            return blackBox;
        },

        isBoosting() {
            return boostActive;
        },

        getContext() {
            return context;
        }
    };
}

module.exports = {
    extractRadarSource,
    getCompiledRadarScript,
    createRadarController
};

