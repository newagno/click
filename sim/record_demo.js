#!/usr/bin/env node
/**
 * Records a practical CryptoSnake offline simulation run to a browser-viewable replay.
 *
 * Outputs:
 *   - logs/demo_replay.json  (raw JSON for scripts / inspection)
 *   - logs/demo_replay.js    (window.DEMO_REPLAY = ... for zero-CORS file:// opening in sim/demo.html)
 *
 * Usage:
 *   node sim/record_demo.js [--radar sprint|v3916] [--seed 2026] [--max-time 600] [--latency 120] [--input-interval 50]
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { World, updateBots } = require('./engine.js');
const radarV3914 = require('./radar_v3914.js');
const radarSprint = require('./radar_sprint.js');

function parseArgs(argv) {
    const args = {
        radar: 'sprint',
        seed: 2026,
        maxTime: 600,
        latency: 120,
        inputInterval: 50,
        sampleEveryTicks: 6, // 10 Hz visual replay at 60 Hz physics
        viewRadius: 720,
        outDir: path.resolve(__dirname, '../logs')
    };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--radar' && i + 1 < argv.length) args.radar = argv[++i];
        else if (a === '--seed' && i + 1 < argv.length) args.seed = parseInt(argv[++i], 10);
        else if (a === '--max-time' && i + 1 < argv.length) args.maxTime = parseFloat(argv[++i]);
        else if (a === '--latency' && i + 1 < argv.length) args.latency = parseFloat(argv[++i]);
        else if (a === '--input-interval' && i + 1 < argv.length) args.inputInterval = parseFloat(argv[++i]);
        else if (a === '--sample-every' && i + 1 < argv.length) args.sampleEveryTicks = Math.max(1, parseInt(argv[++i], 10));
        else if (a === '--out-dir' && i + 1 < argv.length) args.outDir = path.resolve(argv[++i]);
    }
    return args;
}

function samplePts(pts, maxPairs) {
    const totalPairs = pts.length >> 1;
    if (totalPairs <= 1) return pts.map(v => Math.round(v));
    const step = Math.max(1, Math.ceil(totalPairs / maxPairs));
    const out = [];
    for (let i = 0; i < totalPairs; i += step) {
        out.push(Math.round(pts[i * 2]), Math.round(pts[i * 2 + 1]));
    }
    const lastIdx = (totalPairs - 1) * 2;
    if (out.length < 2 || out[out.length - 2] !== Math.round(pts[lastIdx]) || out[out.length - 1] !== Math.round(pts[lastIdx + 1])) {
        out.push(Math.round(pts[lastIdx]), Math.round(pts[lastIdx + 1]));
    }
    return out;
}

function record() {
    const opts = parseArgs(process.argv);
    const factory = opts.radar === 'sprint'
        ? radarSprint.createRadarController
        : radarV3914.createRadarController;

    const dt = 1 / 60;
    const world = new World({ seed: opts.seed });
    world.fillBots();
    const player = world.addSnake({ name: 'Player', guild: 'near', bot: false });
    const radar = factory({
        world,
        playerSnake: player,
        latencyMs: opts.latency,
        radarIntervalMs: opts.inputInterval
    });

    const frames = [];
    const events = [];
    const chart = [];
    let tick = 0;
    let lastEvIdx = 0;
    let nextReportSec = 30;
    let nextChartSec = 2;
    let boostTicks = 0;
    let evadeTicks = 0;
    let bountyCoins = 0;
    let peakCoins = 0;

    console.log('='.repeat(72));
    console.log(`Recording Live Demo: radar=${opts.radar} seed=${opts.seed} maxTime=${opts.maxTime}s RTT=${opts.latency}ms`);
    console.log('='.repeat(72));

    while (player.alive && world.time < opts.maxTime) {
        radar.update(dt);
        updateBots(world, dt);
        world.step(dt);
        tick++;

        if (player.boosting) boostTicks++;
        const d = radar.getDecision();
        if (d && d.raycast_panicked) evadeTicks++;
        if (player.coins > peakCoins) peakCoins = player.coins;

        while (lastEvIdx < world.events.length) {
            const ev = world.events[lastEvIdx++];
            if (ev.type === 'death') {
                const isPlayerKill = Boolean(ev.killer && ev.killer.id === player.id);
                const isPlayerDeath = Boolean(ev.victim && ev.victim.id === player.id);
                if (isPlayerKill) bountyCoins += ev.bounty || 0;
                if (isPlayerKill || isPlayerDeath) {
                    events.push({
                        t: Number(world.time.toFixed(2)),
                        kind: isPlayerDeath ? 'player_death' : 'kill',
                        victim: ev.victim ? ev.victim.name : 'Unknown',
                        killer: ev.killer ? ev.killer.name : (ev.cause === 'border' ? 'WALL' : 'Unknown'),
                        cause: ev.cause,
                        bounty: ev.bounty || 0,
                        x: Math.round(ev.x || 0),
                        y: Math.round(ev.y || 0),
                        segIdx: ev.killerSegIdx != null ? ev.killerSegIdx : null
                    });
                }
            }
        }

        if (world.time >= nextChartSec) {
            chart.push({
                t: Math.round(world.time),
                c: Math.round(player.coins),
                m: Math.round(player.mass),
                k: player.kills
            });
            nextChartSec += 2;
        }

        if (world.time >= nextReportSec) {
            console.log(
                `[T=${String(Math.round(world.time)).padStart(3)}s] ` +
                `Coins: ${String(Math.round(player.coins)).padStart(5)} (${(player.coins / world.time).toFixed(1)}/s) | ` +
                `Mass: ${String(Math.round(player.mass)).padStart(4)} | ` +
                `Kills: ${String(player.kills).padStart(2)} | ` +
                `Boost: ${(100 * boostTicks / tick).toFixed(1)}% | ` +
                `Evade: ${(100 * evadeTicks / tick).toFixed(1)}%`
            );
            nextReportSec += 30;
        }

        if (tick % opts.sampleEveryTicks === 0 || !player.alive) {
            const hx = player.pts[0];
            const hy = player.pts[1];
            const snakes = [];
            const minimapDots = [];

            for (const s of world.snakes.values()) {
                if (!s.alive || !s.pts || s.pts.length < 2) continue;
                const sx = s.pts[0];
                const sy = s.pts[1];
                if (s.id === player.id) continue;
                minimapDots.push(Math.round(sx), Math.round(sy), Math.round(s.mass));
                let near = false;
                for (let p = 0; p < s.pts.length; p += 4) {
                    if (Math.hypot(s.pts[p] - hx, s.pts[p + 1] - hy) < opts.viewRadius) {
                        near = true;
                        break;
                    }
                }
                if (near) {
                    snakes.push({
                        g: s.guild,
                        r: Math.round(s.r),
                        m: Math.round(s.mass),
                        b: s.boosting ? 1 : 0,
                        sh: s.shield ? 1 : 0,
                        n: s.name.slice(0, 12),
                        p: samplePts(s.pts, 20)
                    });
                }
            }

            const food = [];
            for (const f of world.food) {
                if (f.dead) continue;
                if (Math.abs(f.x - hx) <= opts.viewRadius && Math.abs(f.y - hy) <= opts.viewRadius) {
                    food.push(
                        Math.round(f.x),
                        Math.round(f.y),
                        f.v || 1,
                        f.type === 'near' ? 0 : (f.type === 'eth' ? 1 : 2),
                        f.natural === false ? (f.noBonus ? 2 : 1) : 0
                    );
                }
            }

            const win = radar.getContext().window || {};
            frames.push({
                t: Number(world.time.toFixed(2)),
                px: Math.round(hx),
                py: Math.round(hy),
                pa: Number(player.angle.toFixed(3)),
                pr: Math.round(player.r),
                pm: Math.round(player.mass),
                pc: Math.round(player.coins),
                pk: player.kills,
                pb: player.boosting ? 1 : 0,
                psh: player.shield ? 1 : 0,
                pp: samplePts(player.pts, 28),
                d: d ? {
                    ang: Number((d.angle || 0).toFixed(3)),
                    dg: d.raycast_danger || 0,
                    ev: d.raycast_delta_deg || 0,
                    ph: d.phase || 1,
                    sr: Math.round(d.safe_radius || 1700),
                    cm: Math.round(d.cluster_mass || 0),
                    cx: win.lastClusterX !== undefined ? Math.round(win.lastClusterX) : null,
                    cy: win.lastClusterY !== undefined ? Math.round(win.lastClusterY) : null,
                    ps: d.is_path_safe ? 1 : 0
                } : null,
                s: snakes,
                f: food,
                mm: minimapDots
            });
        }
    }

    const duration = Number(world.time.toFixed(2));
    const finalCoins = Math.round(player.coins);
    const boostPct = Number((100 * boostTicks / Math.max(1, tick)).toFixed(2));
    const evadePct = Number((100 * evadeTicks / Math.max(1, tick)).toFixed(2));

    const replay = {
        meta: {
            radar: opts.radar,
            seed: opts.seed,
            maxTime: opts.maxTime,
            latencyMs: opts.latency,
            inputIntervalMs: opts.inputInterval,
            arenaRadius: world.radius,
            playerGuild: player.guild,
            sampleHz: Number((60 / opts.sampleEveryTicks).toFixed(1)),
            duration,
            survived: player.alive,
            coins: finalCoins,
            coinsPerSec: Number((finalCoins / Math.max(0.01, duration)).toFixed(2)),
            bountyCoins,
            foodAndDropCoins: finalCoins - bountyCoins,
            kills: player.kills,
            maxMass: Math.round(player.maxMass),
            boostPct,
            evadePct,
            frameCount: frames.length
        },
        events,
        chart,
        frames
    };

    fs.mkdirSync(opts.outDir, { recursive: true });
    const jsonPath = path.join(opts.outDir, 'demo_replay.json');
    const jsPath = path.join(opts.outDir, 'demo_replay.js');
    const jsonStr = JSON.stringify(replay);
    fs.writeFileSync(jsonPath, jsonStr, 'utf8');
    fs.writeFileSync(jsPath, 'window.DEMO_REPLAY = ' + jsonStr + ';\n', 'utf8');

    console.log('='.repeat(72));
    console.log(`DONE: T=${duration}s | Survived=${player.alive} | Coins=${finalCoins} (${replay.meta.coinsPerSec}/s) | Kills=${player.kills} | MaxMass=${replay.meta.maxMass}`);
    console.log(`Boost=${boostPct}% | Evade=${evadePct}% | Bounty=${bountyCoins} | Food/Drops=${finalCoins - bountyCoins}`);
    console.log(`Saved JSON: ${jsonPath} (${(jsonStr.length / 1024 / 1024).toFixed(2)} MB, ${frames.length} frames)`);
    console.log(`Saved JS  : ${jsPath} (auto-loaded by sim/demo.html)`);
    console.log('='.repeat(72));
}

record();
