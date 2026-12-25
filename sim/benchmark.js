#!/usr/bin/env node
/**
 * CryptoSnake Autonomous Benchmark Runner (sim/benchmark.js)
 *
 * Runs offline Monte Carlo simulations of CryptoSnake with the exact v3.9.14 radar
 * and physical engine, tracking survival time, death causes, and estimating MTTF & lambda.
 *
 * Usage:
 *   node sim/benchmark.js --runs 15 --max-time 3600 --latency 80 --seed 100 [--workers 6] [--json]
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { performance } = require('perf_hooks');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { World, updateBots } = require('./engine.js');
const radarV3914 = require('./radar_v3914.js');
const radarSprint = require('./radar_sprint.js');

function getRadarFactory(radarName) {
    if (radarName === 'sprint') return radarSprint.createRadarController;
    if (radarName === 'v3916') return radarV3914.createRadarController;
    throw new Error(`Unknown radar controller: '${radarName}'. Expected 'v3916' or 'sprint'.`);
}

function getRadarLabel(radarName) {
    return radarName === 'sprint' ? 'Sprint Radar (Season 2)' : 'v3.9.16 Radar';
}

// ═══════════════════════════════════════════════════════════════════
// WORKER THREAD LOGIC
// ═══════════════════════════════════════════════════════════════════
if (!isMainThread) {
    const { attempt, seed, maxTime, latency, inputInterval = 60, radar: radarName = 'v3916' } = workerData;
    const dt = 1 / 60;

    const world = new World({ seed });
    world.fillBots();
    const player = world.addSnake({ name: 'Player', guild: 'near', bot: false });
    const createRadarController = getRadarFactory(radarName);
    const radar = createRadarController({ world, playerSnake: player, latencyMs: latency, radarIntervalMs: inputInterval });

    let massSum = 0;
    let ticks = 0;

    while (player.alive && world.time < maxTime) {
        radar.update(dt);
        updateBots(world, dt);
        world.step(dt);
        ticks++;
        massSum += player.mass;
    }

    const duration = world.time;
    const avgMass = ticks > 0 ? massSum / ticks : player.mass;

    let finishReason = 'timeout';
    let killerInfo = null;

    if (!player.alive) {
        const deathEv = world.events.find(e => e.type === 'death' && e.victim.id === player.id);
        if (deathEv) {
            if (deathEv.cause === 'border') {
                finishReason = 'border';
            } else if (deathEv.cause === 'snake') {
                finishReason = 'snake';
                killerInfo = {
                    id: deathEv.killer ? deathEv.killer.id : null,
                    name: deathEv.killer ? deathEv.killer.name : 'Unknown',
                    mass: deathEv.killerMass != null ? deathEv.killerMass : (deathEv.killer ? deathEv.killer.mass : 0),
                    segIdx: deathEv.killerSegIdx != null ? deathEv.killerSegIdx : 0
                };
            }
        }
    }

    parentPort.postMessage({
        attempt,
        seed,
        duration,
        coins: Math.round(player.coins),
        kills: player.kills,
        avgMass,
        maxMass: player.maxMass,
        finishReason,
        killer: killerInfo,
        blackBox: !player.alive ? radar.getBlackBox() : null
    });
    process.exit(0);
}

// ═══════════════════════════════════════════════════════════════════
// MAIN THREAD LOGIC
// ═══════════════════════════════════════════════════════════════════

function parseArgs(argv) {
    const defaultWorkers = Math.min(6, (os.cpus() && os.cpus().length) || 4);
    const args = {
        runs: 10,
        maxTime: 3600,
        latency: 80,
        inputInterval: 60,
        radar: 'v3916',
        sprint: false,
        seed: 42,
        workers: defaultWorkers,
        json: false
    };

    let hasMaxTime = false;
    let hasLatency = false;
    let hasInputInterval = false;

    for (let i = 2; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--runs' && i + 1 < argv.length) {
            args.runs = parseInt(argv[++i], 10);
        } else if (arg === '--max-time' && i + 1 < argv.length) {
            args.maxTime = parseFloat(argv[++i]);
            hasMaxTime = true;
        } else if (arg === '--latency' && i + 1 < argv.length) {
            args.latency = parseFloat(argv[++i]);
            hasLatency = true;
        } else if (arg === '--input-interval' && i + 1 < argv.length) {
            const parsed = parseFloat(argv[++i]);
            if (parsed > 0) {
                args.inputInterval = parsed;
                hasInputInterval = true;
            }
        } else if (arg === '--radar' && i + 1 < argv.length) {
            const radarName = argv[++i];
            getRadarFactory(radarName); // validate immediately
            args.radar = radarName;
        } else if (arg === '--sprint') {
            args.sprint = true;
        } else if (arg === '--seed' && i + 1 < argv.length) {
            args.seed = parseInt(argv[++i], 10);
        } else if (arg === '--workers' && i + 1 < argv.length) {
            args.workers = Math.max(1, parseInt(argv[++i], 10));
        } else if (arg === '--json') {
            args.json = true;
        }
    }

    if (args.sprint) {
        if (!hasMaxTime) args.maxTime = 600;
        if (!hasLatency) args.latency = 120;
        if (!hasInputInterval) args.inputInterval = 50;
    }

    return args;
}

function quantile(sortedArr, q) {
    if (!sortedArr || sortedArr.length === 0) return 0;
    return sortedArr[Math.min(sortedArr.length - 1, Math.floor(q * sortedArr.length))];
}

/**
 * Wilson-Hilferty transformation for Chi-Square quantiles
 * to compute exact Poisson 95% confidence intervals.
 */
function chiSquareQuantile(p, df) {
    if (df <= 0) return 0;
    const z = p === 0.025 ? -1.95996398454 : (p === 0.975 ? 1.95996398454 : 0);
    const term = 1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df));
    return df * Math.pow(term, 3);
}

function calculatePoissonCI(deaths, exposureTime) {
    if (exposureTime <= 0) return { lambda: 0, low: 0, high: 0 };
    const lambda = deaths / exposureTime;

    if (deaths === 0) {
        const high = -Math.log(0.05) / exposureTime;
        return { lambda: 0, low: 0, high };
    }

    const dfLower = 2 * deaths;
    const dfUpper = 2 * (deaths + 1);

    const low = chiSquareQuantile(0.025, dfLower) / (2 * exposureTime);
    const high = chiSquareQuantile(0.975, dfUpper) / (2 * exposureTime);

    return {
        lambda,
        low: Math.max(0, low),
        high
    };
}

function runSingleSimulationSync({ attempt, seed, maxTime, latency, inputInterval = 60, radar: radarName = 'v3916' }) {
    const dt = 1 / 60;
    const world = new World({ seed });
    world.fillBots();
    const player = world.addSnake({ name: 'Player', guild: 'near', bot: false });
    const createRadarController = getRadarFactory(radarName);
    const radar = createRadarController({ world, playerSnake: player, latencyMs: latency, radarIntervalMs: inputInterval });

    let massSum = 0;
    let ticks = 0;

    while (player.alive && world.time < maxTime) {
        radar.update(dt);
        updateBots(world, dt);
        world.step(dt);
        ticks++;
        massSum += player.mass;
    }

    const duration = world.time;
    const avgMass = ticks > 0 ? massSum / ticks : player.mass;

    let finishReason = 'timeout';
    let killerInfo = null;

    if (!player.alive) {
        const deathEv = world.events.find(e => e.type === 'death' && e.victim.id === player.id);
        if (deathEv) {
            if (deathEv.cause === 'border') {
                finishReason = 'border';
            } else if (deathEv.cause === 'snake') {
                finishReason = 'snake';
                killerInfo = {
                    id: deathEv.killer ? deathEv.killer.id : null,
                    name: deathEv.killer ? deathEv.killer.name : 'Unknown',
                    mass: deathEv.killerMass != null ? deathEv.killerMass : (deathEv.killer ? deathEv.killer.mass : 0),
                    segIdx: deathEv.killerSegIdx != null ? deathEv.killerSegIdx : 0
                };
            }
        }
    }

    return {
        attempt,
        seed,
        duration,
        coins: Math.round(player.coins),
        kills: player.kills,
        avgMass,
        maxMass: player.maxMass,
        finishReason,
        killer: killerInfo,
        blackBox: !player.alive ? radar.getBlackBox() : null
    };
}

function runBenchmark() {
    const opts = parseArgs(process.argv);
    const blackboxDir = path.resolve(__dirname, '../logs/sim_blackbox');
    fs.mkdirSync(blackboxDir, { recursive: true });

    console.log('='.repeat(80));
    console.log(`CryptoSnake Offline Simulation Benchmark (${getRadarLabel(opts.radar)})`);
    console.log(`Mode        : ${opts.sprint ? 'Sprint 600s' : 'Standard'}`);
    console.log(`Target Runs : ${opts.runs} valid runs (excluding spawn deaths < 45s)`);
    console.log(`Max Time    : ${opts.maxTime}s per run`);
    console.log(`Latency     : ${opts.latency}ms`);
    console.log(`Input Rate  : ${opts.inputInterval}ms (${(1000 / opts.inputInterval).toFixed(1)} Hz)`);
    console.log(`Base Seed   : ${opts.seed}`);
    console.log(`Workers     : ${opts.workers}`);
    console.log(`Blackbox Dir: ${blackboxDir}`);
    console.log('='.repeat(80));

    const benchStartReal = performance.now();
    const validRuns = [];
    let spawnDeathsCount = 0;
    let nextAttempt = 0;

    function getNextTaskData() {
        nextAttempt++;
        const attempt = nextAttempt;
        const seed = ((opts.seed + attempt * 10007) ^ (attempt * 2654435761)) >>> 0;
        return { attempt, seed, maxTime: opts.maxTime, latency: opts.latency, inputInterval: opts.inputInterval, radar: opts.radar };
    }

    function handleRunResult(data) {
        let bbFilename = null;
        if (data.blackBox) {
            bbFilename = path.join(blackboxDir, `death_run${data.attempt}_seed${data.seed}.json`);
            try {
                fs.writeFileSync(bbFilename, JSON.stringify(data.blackBox, null, 2), 'utf8');
            } catch (e) {
                console.error(`Warning: Failed to save blackbox: ${e.message}`);
            }
        }

        if (data.duration < 45 && data.finishReason !== 'timeout') {
            spawnDeathsCount++;
            console.log(
                `[ATTEMPT ${data.attempt}] ⚠️ SPAWN DEATH (<45s) at ${data.duration.toFixed(2)}s | ` +
                `Reason: ${data.finishReason}${data.killer ? ` (killer: ${data.killer.name}, m: ${data.killer.mass.toFixed(1)}, seg: ${data.killer.segIdx})` : ''} | ` +
                `Spawn Deaths: ${spawnDeathsCount}`
            );
            return false;
        }

        const runIdx = validRuns.length + 1;
        const record = {
            runIdx: runIdx,
            attempt: data.attempt,
            seed: data.seed,
            duration: data.duration,
            coins: data.coins,
            kills: data.kills,
            avgMass: data.avgMass,
            maxMass: data.maxMass,
            finishReason: data.finishReason,
            killer: data.killer,
            blackboxPath: bbFilename
        };

        validRuns.push(record);

        const reasonStr = data.finishReason === 'timeout'
            ? 'TIMEOUT (SURVIVED)'
            : (data.finishReason === 'border'
                ? 'BORDER (WALL)'
                : `SNAKE (killer: "${data.killer.name}", m:${data.killer.mass.toFixed(0)}, seg:${data.killer.segIdx})`);

        console.log(
            `[RUN ${runIdx}/${opts.runs}] T: ${data.duration.toFixed(1)}s | ` +
            `Coins: ${data.coins} | Kills: ${data.kills} | ` +
            `Avg Mass: ${data.avgMass.toFixed(1)} | Max Mass: ${data.maxMass.toFixed(1)} | ` +
            `${reasonStr}`
        );

        return true;
    }

    function printSummaryAndExit() {
        const benchDurationReal = (performance.now() - benchStartReal) / 1000;

        let totalExposureSec = 0;
        let deathsCount = 0;
        const deathCategories = {
            wall: 0,
            headToHead: 0,
            headToBodySmall: 0,
            headToBodyBig: 0
        };

        for (const r of validRuns) {
            totalExposureSec += r.duration;
            if (r.finishReason !== 'timeout') {
                deathsCount++;
                if (r.finishReason === 'border') {
                    deathCategories.wall++;
                } else if (r.finishReason === 'snake' && r.killer) {
                    if (r.killer.segIdx <= 2) {
                        deathCategories.headToHead++;
                    } else if (r.killer.mass < 150) {
                        deathCategories.headToBodySmall++;
                    } else {
                        deathCategories.headToBodyBig++;
                    }
                }
            }
        }

        const stats = calculatePoissonCI(deathsCount, totalExposureSec);
        const mttfSec = deathsCount > 0 ? (totalExposureSec / deathsCount) : totalExposureSec;
        const mttfMin = mttfSec / 60;
        const mttfHours = mttfSec / 3600;

        const totalSimHours = totalExposureSec / 3600;
        const simSpeedup = benchDurationReal > 0 ? (totalExposureSec / benchDurationReal) : 0;

        console.log('\n' + '='.repeat(80));
        console.log('                       BENCHMARK SUMMARY REPORT');
        console.log('='.repeat(80));
        console.log(`Evaluated Runs    : ${validRuns.length} runs`);
        console.log(`Spawn Deaths (<45s): ${spawnDeathsCount} (discarded from MTTF exposure)`);
        console.log(`Total Sim Time    : ${totalExposureSec.toFixed(1)}s (${totalSimHours.toFixed(2)} simulation hours)`);
        console.log(`Real Time Elapsed : ${benchDurationReal.toFixed(2)}s (${simSpeedup.toFixed(1)}x real-time speed)`);
        console.log(`Total Deaths      : ${deathsCount} / ${validRuns.length}`);
        console.log('-'.repeat(80));

        console.log(`Death Intensity λ : ${stats.lambda.toExponential(4)} deaths/sec`);
        console.log(`95% Conf. Interval: [${stats.low.toExponential(4)}, ${stats.high.toExponential(4)}] deaths/sec`);
        console.log(`MTTF (1 / λ)      : ${mttfSec.toFixed(1)}s (${mttfMin.toFixed(2)} min | ${mttfHours.toFixed(2)} hours)`);
        console.log('-'.repeat(80));

        const coinsSorted = validRuns.map(r => r.coins).sort((a, b) => a - b);
        const totalCoins = validRuns.reduce((acc, r) => acc + r.coins, 0);
        const totalKills = validRuns.reduce((acc, r) => acc + r.kills, 0);
        const totalMaxMass = validRuns.reduce((acc, r) => acc + r.maxMass, 0);
        const survivedRuns = validRuns.filter(r => r.finishReason === 'timeout');
        const survivedCount = survivedRuns.length;
        const survivalRate = validRuns.length > 0 ? survivedCount / validRuns.length : 0;
        const avgCoins = validRuns.length > 0 ? totalCoins / validRuns.length : 0;
        const medianCoins = quantile(coinsSorted, 0.5);
        const p90Coins = quantile(coinsSorted, 0.9);
        const maxCoins = coinsSorted.length > 0 ? coinsSorted[coinsSorted.length - 1] : 0;
        const minCoins = coinsSorted.length > 0 ? coinsSorted[0] : 0;
        const avgCoinsPerSec = totalExposureSec > 0 ? totalCoins / totalExposureSec : 0;
        const avgKills = validRuns.length > 0 ? totalKills / validRuns.length : 0;
        const avgMaxMass = validRuns.length > 0 ? totalMaxMass / validRuns.length : 0;
        const survivedAvgCoins = survivedCount > 0
            ? survivedRuns.reduce((acc, r) => acc + r.coins, 0) / survivedCount
            : 0;
        const survivedMaxCoins = survivedCount > 0
            ? Math.max(...survivedRuns.map(r => r.coins))
            : 0;

        const scoring = {
            survivedCount,
            survivalRate,
            avgCoins,
            medianCoins,
            p90Coins,
            maxCoins,
            minCoins,
            avgCoinsPerSec,
            avgKills,
            avgMaxMass,
            survivedAvgCoins,
            survivedMaxCoins
        };

        console.log('SCORING / SPRINT METRICS:');
        console.log(`  Survival Rate          : ${survivedCount} / ${validRuns.length} (${(survivalRate * 100).toFixed(1)}%)`);
        console.log(`  Coins (avg / med / p90): ${avgCoins.toFixed(1)} / ${medianCoins.toFixed(0)} / ${p90Coins.toFixed(0)} (min: ${minCoins}, max: ${maxCoins})`);
        console.log(`  Avg Coins / sec        : ${avgCoinsPerSec.toFixed(2)}`);
        console.log(`  Avg Kills              : ${avgKills.toFixed(2)}`);
        console.log(`  Avg Max Mass           : ${avgMaxMass.toFixed(1)}`);
        console.log(`  Survived-Only Coins    : avg ${survivedAvgCoins.toFixed(1)} / max ${survivedMaxCoins}`);
        console.log('-'.repeat(80));

        console.log('DEATH CAUSE BREAKDOWN:');
        const pct = (n) => deathsCount > 0 ? ((n / deathsCount) * 100).toFixed(1) + '%' : '0.0%';
        console.log(`  1. Arena Border (Wall)                     : ${deathCategories.wall} (${pct(deathCategories.wall)})`);
        console.log(`  2. Head-to-Head with heavier bot (seg <= 2): ${deathCategories.headToHead} (${pct(deathCategories.headToHead)})`);
        console.log(`  3. Head-to-Body small bot (m < 150, seg > 2): ${deathCategories.headToBodySmall} (${pct(deathCategories.headToBodySmall)})`);
        console.log(`  4. Head-to-Body big bot (m >= 150, seg > 2): ${deathCategories.headToBodyBig} (${pct(deathCategories.headToBodyBig)})`);
        console.log('='.repeat(80));

        const result = {
            options: opts,
            validRunsCount: validRuns.length,
            spawnDeathsCount: spawnDeathsCount,
            totalExposureSec: totalExposureSec,
            realDurationSec: benchDurationReal,
            simSpeedup: simSpeedup,
            deathsCount: deathsCount,
            lambda: stats.lambda,
            lambdaCI95: [stats.low, stats.high],
            mttfSec: mttfSec,
            mttfMin: mttfMin,
            mttfHours: mttfHours,
            scoring: scoring,
            deathCategories: deathCategories,
            runs: validRuns
        };

        if (opts.json) {
            console.log('\n--- JSON OUTPUT ---');
            console.log(JSON.stringify(result, null, 2));
        }

        return result;
    }

    if (opts.workers === 1) {
        while (validRuns.length < opts.runs) {
            const task = getNextTaskData();
            const result = runSingleSimulationSync(task);
            handleRunResult(result);
        }
        return printSummaryAndExit();
    }

    return new Promise((resolve) => {
        const activeWorkers = new Set();
        let isDone = false;

        function checkAndDispatch() {
            if (isDone) return;
            if (validRuns.length >= opts.runs) {
                isDone = true;
                for (const w of activeWorkers) {
                    w.terminate();
                }
                activeWorkers.clear();
                resolve(printSummaryAndExit());
                return;
            }

            while (activeWorkers.size < opts.workers && (validRuns.length + activeWorkers.size) < opts.runs) {
                const task = getNextTaskData();
                const worker = new Worker(__filename, { workerData: task });
                activeWorkers.add(worker);

                worker.on('message', (msg) => {
                    activeWorkers.delete(worker);
                    handleRunResult(msg);
                    checkAndDispatch();
                });

                worker.on('error', (err) => {
                    activeWorkers.delete(worker);
                    console.error(`Worker error on attempt ${task.attempt}:`, err);
                    checkAndDispatch();
                });
            }
        }

        checkAndDispatch();
    });
}

if (require.main === module) {
    runBenchmark();
}

module.exports = {
    runBenchmark,
    parseArgs,
    calculatePoissonCI
};
