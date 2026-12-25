/**
 * CryptoSnake Season 2 Offline Sprint Radar Controller (sim/radar_sprint.js)
 *
 * Native JS controller modeled on the proven v3.9.16 geometry (potential field,
 * whisker raycaster, Hard Evade, getCloseClearance, prevSideMinD), upgraded
 * for 600s sprint scoring under WebSocket RTT latency:
 *   1. RTT latency compensation (predicted head + enemy head extrapolation)
 *   2. Wall-pinch early escape near arena border
 *   3. High-tempo safe sprint boost engine (cluster sprint + open-field grazing)
 *   4. Own-guild 2x coin & early-phase grazing weights
 *
 * Exposes the same interface as sim/radar_v3914.js:
 *   update(dt), getDecision(), getBlackBox(), isBoosting(), getContext(), getStats()
 */

'use strict';

function wrapAngle(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

function createRadarController({ world, playerSnake, latencyMs = 80, radarIntervalMs = 50 }) {
    const blackBox = [];
    const radarIntervalSec = Math.max(1, radarIntervalMs) / 1000;
    const latencySec = Math.max(0, latencyMs) / 1000;
    const latencyQueue = [];

    const state = {
        phase: 1,
        lastClusterX: undefined,
        lastClusterY: undefined,
        evadeLockUntil: 0,
        evadeLockAngle: undefined,
        lastEvadeSign: 0,
        lastEvadeTime: 0,
        lastTickMs: 0,
        actualBoost: false
    };

    const context = {
        window: state
    };

    let nextRadarTime = 0;
    let boostActive = false;
    let boostStartTime = 0;
    let boostCooldownUntil = 0;
    let lastDecision = null;
    let boostTicks = 0;
    let totalTicks = 0;

    function evaluate() {
        const jsT0 = Date.now();
        const me = playerSnake;
        if (!me || !me.alive || !me.pts || me.pts.length < 2) {
            return {
                is_dead: true,
                coins: String(Math.floor((me && me.coins) || 0)),
                len: String(Math.round((me && me.mass) || 0)),
                kills: String((me && me.kills) || 0),
                angle: null,
                should_boost: false
            };
        }

        const meMass = me.mass || 0;
        const currentCoins = String(Math.floor(me.coins || 0));
        const currentLen = String(Math.round(meMass));
        const currentKills = String(me.kills || 0);

        const hx = me.pts[0];
        const hy = me.pts[1];
        const myGuild = me.guild || 'near';
        const meR = me.r || (10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, meMass))));
        const rawAng = (me.angle !== undefined) ? me.angle : me.ang;
        let headingX = (me.pts.length >= 4) ? (hx - me.pts[2]) : Math.cos(rawAng || 0);
        let headingY = (me.pts.length >= 4) ? (hy - me.pts[3]) : Math.sin(rawAng || 0);
        const hNorm = Math.hypot(headingX, headingY) || 1.0;
        headingX /= hNorm;
        headingY /= hNorm;
        const currentHeading = (rawAng !== undefined) ? rawAng : Math.atan2(headingY, headingX);

        // 1. Food & drop scan (own-guild 2x coin priority + aheadFoodVal for cruising sprint)
        let foodFx = 0;
        let foodFy = 0;
        let aheadFoodVal = 0;
        const drops = [];

        if (world.food && world.food.length > 0) {
            for (const f of world.food) {
                if (f.dead) continue;
                const dx = f.x - hx;
                const dy = f.y - hy;
                const dist = Math.hypot(dx, dy);
                if (dist < 1) continue;

                const ux = dx / dist;
                const uy = dy / dist;
                const cosAngle = ux * headingX + uy * headingY;

                if (dist < 55 && cosAngle < -0.1 && f.natural !== false) continue;

                const isMyGuildCoin = (f.type === myGuild);
                if (dist <= 340 && cosAngle > 0.72) {
                    aheadFoodVal += (f.v || 1) * (isMyGuildCoin ? 2.0 : 1.0);
                }

                if (dist <= 820) {
                    const valMult = (f.natural === false && f.v) ? Math.min(2.5, Math.sqrt(f.v) * 1.15) : 1.0;
                    let alignMult = Math.max(0.65, 1.0 + 0.55 * cosAngle);
                    if (dist < 150 && cosAngle > 0.72) alignMult *= 2.35;
                    const guildWeight = isMyGuildCoin ? 5.2 : 1.0;
                    const effDist = dist * (dist + 35.0);
                    const force = (guildWeight * valMult * alignMult) / effDist;
                    foodFx += ux * force;
                    foodFy += uy * force;
                }

                if (f.natural === false && dist <= 950 && (!f.noBonus || dist <= 260)) {
                    const effectiveVal = (f.v || 1) * ((isMyGuildCoin && !f.noBonus) ? 2.2 : 1.0);
                    drops.push({ x: f.x, y: f.y, v: effectiveVal, dist: dist });
                }
            }
        }

        // 2. Chained BFS clustering of drops (65px linkage, sprint threshold >= 15 mass)
        let clusterFx = 0;
        let clusterFy = 0;
        let bestCluster = null;

        if (drops.length >= 3) {
            const visited = new Uint8Array(drops.length);
            for (let i = 0; i < drops.length; i++) {
                if (visited[i]) continue;
                visited[i] = 1;
                const queue = [i];
                let cMass = 0;
                let cCount = 0;
                let sumX = 0;
                let sumY = 0;
                let minDropDist = 9999;
                let nearestX = drops[i].x;
                let nearestY = drops[i].y;

                while (queue.length > 0) {
                    const curr = queue.pop();
                    const dItem = drops[curr];
                    cMass += dItem.v;
                    cCount += 1;
                    sumX += dItem.x * dItem.v;
                    sumY += dItem.y * dItem.v;
                    if (dItem.dist < minDropDist) {
                        minDropDist = dItem.dist;
                        nearestX = dItem.x;
                        nearestY = dItem.y;
                    }
                    for (let j = 0; j < drops.length; j++) {
                        if (visited[j]) continue;
                        const ddx = dItem.x - drops[j].x;
                        const ddy = dItem.y - drops[j].y;
                        if (ddx * ddx + ddy * ddy <= 4225) {
                            visited[j] = 1;
                            queue.push(j);
                        }
                    }
                }

                if (cMass >= 15) {
                    const cxDrop = 0.50 * (sumX / cMass) + 0.50 * nearestX;
                    const cyDrop = 0.50 * (sumY / cMass) + 0.50 * nearestY;
                    const cDist = Math.hypot(cxDrop - hx, cyDrop - hy);
                    if (cDist > 550 && cMass < 55) continue;
                    const cAngle = Math.atan2(cyDrop - hy, cxDrop - hx);
                    const cCos = Math.cos(cAngle - currentHeading);
                    const dirBonus = 1.0 + 0.35 * cCos;
                    const stickyBonus = (state.lastClusterX !== undefined && Math.hypot(cxDrop - state.lastClusterX, cyDrop - state.lastClusterY) < 95) ? 1.30 : 1.0;
                    const cScore = (Math.pow(cMass, 1.15) * dirBonus * stickyBonus) / Math.max(45, Math.pow(cDist, 0.85));
                    if (!bestCluster || cScore > (bestCluster.score || 0)) {
                        bestCluster = {
                            mass: cMass,
                            count: cCount,
                            x: cxDrop,
                            y: cyDrop,
                            dist: cDist,
                            nearestDist: minDropDist,
                            score: cScore
                        };
                    }
                }
            }
        }
        if (bestCluster) {
            state.lastClusterX = bestCluster.x;
            state.lastClusterY = bestCluster.y;
        } else {
            state.lastClusterX = undefined;
        }

        // Corridor safety check to bestCluster (360px, +-20 deg cone)
        let isPathSafe = true;
        if (bestCluster) {
            const pathAngle = Math.atan2(bestCluster.y - hy, bestCluster.x - hx);
            for (const other of world.snakes.values()) {
                if (other.id === me.id || !other.alive || other.guild === myGuild) continue;
                if (!other.pts || other.pts.length < 2) continue;
                const step = other.pts.length > 40 ? 4 : 2;
                for (let p = 0; p < other.pts.length; p += step) {
                    const ox = other.pts[p];
                    const oy = other.pts[p + 1];
                    const enemyDist = Math.hypot(ox - hx, oy - hy);
                    if (enemyDist > Math.min(bestCluster.dist, 360)) continue;
                    const enemyAngle = Math.atan2(oy - hy, ox - hx);
                    const angleDiff = Math.abs(wrapAngle(enemyAngle - pathAngle));
                    if (angleDiff < 0.35) {
                        isPathSafe = false;
                        break;
                    }
                }
                if (!isPathSafe) break;
            }
        }

        // 3. Enemy avoidance (skin-to-skin + top-3 body segments + head velocity extrapolation)
        const avoidRadius = (meMass < 220) ? 230 : Math.max(205, Math.min(255, 180 + meMass * 0.04));
        let avoidFx = 0;
        let avoidFy = 0;
        let minEnemyDist = 9999;
        let minSkinDist = 9999.0;
        let minFrontEnemyDist = 9999;
        let minEx = hx;
        let minEy = hy;
        let nearestEnemy = null;
        const enemySnapList = [];

        for (const other of world.snakes.values()) {
            if (other.id === me.id || !other.alive) continue;
            if (other.guild === myGuild) continue;
            if (!other.pts || other.pts.length < 2) continue;

            const otherMass = other.mass || 0;
            const oR = other.r || (10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, otherMass))));
            let thisMinDist = 9999;
            const stepP = other.pts.length <= 8 ? 2 : 4;
            const bodyForces = [];

            for (let p = 0; p < other.pts.length; p += stepP) {
                const ox = other.pts[p];
                const oy = other.pts[p + 1];
                const odist = Math.hypot(ox - hx, oy - hy);
                if (odist < thisMinDist) thisMinDist = odist;
                if (odist < minEnemyDist) {
                    minEnemyDist = odist;
                    minEx = ox;
                    minEy = oy;
                    nearestEnemy = {
                        id: other.id,
                        name: other.name || ('Snake#' + other.id),
                        mass: Math.round(otherMass),
                        dist: Math.round(odist),
                        is_head: (p === 0)
                    };
                }

                const skinDist = Math.max(12.0, odist - (meR + oR) * 0.85);
                if (skinDist < minSkinDist) {
                    minSkinDist = skinDist;
                }

                const segCos = ((ox - hx) / (odist || 1)) * headingX + ((oy - hy) / (odist || 1)) * headingY;
                if (segCos > 0.25 && odist < minFrontEnemyDist) {
                    minFrontEnemyDist = odist;
                }

                let headMultiplier = (p === 0) ? 2.8 : 1.0;
                if (p === 0 && other.pts.length >= 4) {
                    const evx = ox - other.pts[2];
                    const evy = oy - other.pts[3];
                    const evNorm = Math.hypot(evx, evy) || 1.0;
                    const appCos = ((hx - ox) / (odist || 1)) * (evx / evNorm) + ((hy - oy) / (odist || 1)) * (evy / evNorm);
                    if (appCos > 0.2) headMultiplier *= (1.0 + 0.65 * appCos);
                }

                if (odist < avoidRadius && odist > 1) {
                    const closeBoost = (odist < 155) ? ((odist < 105) ? 3.0 : 1.85) : 1.0;
                    const force = (105.0 * headMultiplier * closeBoost) / (skinDist * skinDist);
                    const fx = ((hx - ox) / odist) * force;
                    const fy = ((hy - oy) / odist) * force;
                    if (p === 0) {
                        avoidFx += fx;
                        avoidFy += fy;
                    } else {
                        bodyForces.push([fx, fy, force]);
                    }
                }
            }

            if (bodyForces.length > 0) {
                bodyForces.sort((a, b) => b[2] - a[2]);
                const top3 = bodyForces.slice(0, 3);
                for (const bf of top3) {
                    avoidFx += bf[0];
                    avoidFy += bf[1];
                }
            }

            if (thisMinDist < 360 && enemySnapList.length < 10) {
                try {
                    const ehx2 = (other.pts.length >= 4) ? (other.pts[0] - other.pts[2]) : 0;
                    const ehy2 = (other.pts.length >= 4) ? (other.pts[1] - other.pts[3]) : 0;
                    const polyPts = [];
                    for (let pi = 0; pi < other.pts.length && polyPts.length < 24; pi += 4) {
                        polyPts.push(Math.round(other.pts[pi]), Math.round(other.pts[pi + 1]));
                    }
                    enemySnapList.push({
                        n: String(other.name || ('#' + other.id)).slice(0, 10),
                        m: Math.round(otherMass),
                        r: Math.round(oR),
                        d: Math.round(thisMinDist),
                        hx: Math.round(other.pts[0]),
                        hy: Math.round(other.pts[1]),
                        hd: Number(Math.atan2(ehy2, ehx2).toFixed(2)),
                        pts: polyPts
                    });
                } catch (eSnap) {}
            }
        }

        // Long-range cluster magnet
        if (bestCluster && bestCluster.dist > 45) {
            const cDist = bestCluster.dist;
            const cappedMass = Math.min(bestCluster.mass, 380);
            const safetyDamp = isPathSafe ? (minEnemyDist < 150 ? 0.75 : 1.50) : (minEnemyDist > 175 ? 0.58 : 0.24);
            const cForce = (cappedMass / (cDist * (108.0 + 0.31 * cDist))) * safetyDamp;
            clusterFx = ((bestCluster.x - hx) / cDist) * cForce;
            clusterFy = ((bestCluster.y - hy) / cDist) * cForce;
        }

        // 4. Arena wall repulsion (wider buffer when an enemy is nearby to prevent wall herding)
        let wallFx = 0;
        let wallFy = 0;
        const distFromCenter = Math.hypot(hx, hy);
        const arenaRadius = world.radius || 2000;
        const wallBuffer = (minEnemyDist < 190)
            ? Math.max(280, Math.min(350, meMass * 0.06))
            : Math.max(250, Math.min(320, meMass * 0.05));
        const safeRadius = arenaRadius - wallBuffer;

        if (distFromCenter > safeRadius) {
            let wallForce = ((distFromCenter - safeRadius) / wallBuffer) * 20.0;
            if (distFromCenter > arenaRadius - 185) {
                wallForce *= 2.6;
            }
            wallFx = -(hx / (distFromCenter || 1)) * wallForce;
            wallFy = -(hy / (distFromCenter || 1)) * wallForce;
        }

        // 5. 3-phase sprint weights
        let phase = state.phase || 1;
        if (meMass < 350) phase = 1;
        else if (phase === 3 && meMass < 1400) phase = 2;
        else if (phase !== 3 && meMass >= 1600) phase = 3;
        else if (phase === 1 && meMass >= 400) phase = 2;
        state.phase = phase;

        let foodWeight = 1.35;
        let clusterWeight = 2.4;
        if (phase === 3) {
            foodWeight = 2.25 + Math.min(0.55, Math.max(0, meMass - 1600) * 0.0007);
            clusterWeight = 3.8;
        } else if (phase === 2) {
            foodWeight = 1.65;
            clusterWeight = 3.2;
        }

        if (minEnemyDist < 115) {
            foodWeight *= 0.45;
            clusterWeight *= 0.15;
        } else if (minEnemyDist < 170) {
            foodWeight *= 0.72;
            clusterWeight *= 0.38;
        }

        const finalX = foodFx * foodWeight + clusterFx * clusterWeight + avoidFx * 5.0 + wallFx * 7.5;
        const finalY = foodFy * foodWeight + clusterFy * clusterWeight + avoidFy * 5.0 + wallFy * 7.5;
        let targetAngle = Math.atan2(finalY, finalX);

        // RTT latency compensation: predict own head after tau
        const tau = latencySec;
        const selfSpeed = me.boosting ? 340 : 170;
        const predSelfDist = selfSpeed * tau * 0.85;
        const predHx = hx + headingX * predSelfDist;
        const predHy = hy + headingY * predSelfDist;

        const checkRaySafety = (angle) => {
            const maxR = arenaRadius - 1.5 * meR;
            const maxRSq = maxR * maxR;
            const speedMult = me.boosting ? (1.32 + tau * 0.8) : (1.15 + tau * 0.55);
            const rayDists = [
                (meR + 12) * speedMult,
                (2.2 * meR + 25) * speedMult,
                (3.4 * meR + 50) * speedMult,
                (4.6 * meR + 85) * speedMult
            ];
            for (let i = 0; i < rayDists.length; i++) {
                const d = rayDists[i];
                const danger = rayDists.length - i;
                const spread = (i <= 1) ? [-0.42, -0.21, 0, 0.21, 0.42] : ((i === 2) ? [-0.22, 0, 0.22] : [-0.15, 0, 0.15]);
                // For i === 0 check from BOTH current (hx, hy) and predicted (predHx, predHy)
                const anchorCount = (i === 0 && predSelfDist > 1) ? 2 : 1;
                for (let aIdx = 0; aIdx < anchorCount; aIdx++) {
                    const ax = (i === 0 && aIdx === 0) ? hx : predHx;
                    const ay = (i === 0 && aIdx === 0) ? hy : predHy;
                    for (let sIdx = 0; sIdx < spread.length; sIdx++) {
                        const a = angle + spread[sIdx];
                        const px = ax + Math.cos(a) * d;
                        const py = ay + Math.sin(a) * d;
                        if (px * px + py * py > maxRSq) return danger;

                        for (const other of world.snakes.values()) {
                            if (other.id === me.id || !other.alive) continue;
                            if (other.guild === myGuild) continue;
                            if (!other.pts || other.pts.length < 2) continue;

                            const otherR = other.r || (10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, other.mass || 0))));
                            const hitDist = otherR + meR + (spread[sIdx] === 0 ? 12 : 8);
                            const hitDistSq = hitDist * hitDist;

                            // Vector head extrapolation + RTT lead
                            if (other.pts.length >= 4) {
                                const ehx = other.pts[0];
                                const ehy = other.pts[1];
                                const edist = Math.hypot(ehx - ax, ehy - ay);
                                if (edist < 320) {
                                    let vx = ehx - other.pts[2];
                                    let vy = ehy - other.pts[3];
                                    const vNorm = Math.hypot(vx, vy) || 1.0;
                                    vx /= vNorm;
                                    vy /= vNorm;
                                    const appCosRay = ((ax - ehx) / (edist || 1)) * vx + ((ay - ehy) / (edist || 1)) * vy;
                                    if (appCosRay > -0.35) {
                                        const enemySpeed = other.boosting ? 340 : 170;
                                        const rttLead = enemySpeed * tau;
                                        const leadL = Math.max(26.0, Math.min(54.0, edist * 0.28)) * (1.0 + 0.30 * Math.max(0, appCosRay)) + rttLead;
                                        const p1x = ehx + vx * (0.5 * leadL) - px;
                                        const p1y = ehy + vy * (0.5 * leadL) - py;
                                        if (p1x * p1x + p1y * p1y < hitDistSq) return danger;
                                        if (i >= 1) {
                                            const p2x = ehx + vx * leadL - px;
                                            const p2y = ehy + vy * leadL - py;
                                            if (p2x * p2x + p2y * p2y < hitDistSq) return danger;
                                        }
                                    }
                                }
                            }

                            for (let p = 0; p < other.pts.length; p += 2) {
                                const sx = other.pts[p] - px;
                                const sy = other.pts[p + 1] - py;
                                if (sx * sx + sy * sy < hitDistSq) return danger;
                            }
                        }
                    }
                }
            }
            return 0;
        };

        const nowMs = Math.round(world.time * 1000);
        const tickDtMs = state.lastTickMs ? (nowMs - state.lastTickMs) : 50;
        state.lastTickMs = nowMs;

        const enemyBearing = (Math.hypot(avoidFx, avoidFy) > 0.005) ? Math.atan2(-avoidFy, -avoidFx) : Math.atan2(minEy - hy, minEx - hx);
        const enemyRel = wrapAngle(enemyBearing - currentHeading);

        if (state.evadeLockUntil && nowMs < state.evadeLockUntil && state.evadeLockAngle !== undefined) {
            const lockDanger = checkRaySafety(state.evadeLockAngle);
            const lockEnemyClearance = Math.abs(wrapAngle(state.evadeLockAngle - enemyBearing));
            const lockDeltaFromHeading = Math.abs(wrapAngle(state.evadeLockAngle - currentHeading));
            if (minEnemyDist < 130 && (lockDanger > 0 || lockEnemyClearance < 0.95 || (lockDeltaFromHeading < 0.45 && minFrontEnemyDist < 150))) {
                state.evadeLockUntil = 0;
            } else if (lockDanger <= 1 && (minEnemyDist >= 190 || lockEnemyClearance >= 0.85)) {
                targetAngle = state.evadeLockAngle;
            }
        }

        const primaryDanger = checkRaySafety(targetAngle);
        const headingDanger = checkRaySafety(currentHeading);
        let raycastPanicked = false;
        let raycastDeltaDeg = 0;
        const raycastDanger = Math.max(primaryDanger, headingDanger);
        const closeEmergency = (minSkinDist < 45 && raycastDanger >= 1);
        const candDebug = {};

        const getCloseClearance = (angle) => {
            let minClr = 120.0;
            const probes = [48.0, 92.0];
            for (let pi = 0; pi < 2; pi++) {
                const d = probes[pi];
                const px = hx + Math.cos(angle) * d;
                const py = hy + Math.sin(angle) * d;
                const wClr = (arenaRadius - meR) - Math.hypot(px, py);
                if (wClr < minClr) minClr = wClr;
                for (const other of world.snakes.values()) {
                    if (other.id === me.id || !other.alive || other.guild === myGuild) continue;
                    if (!other.pts || other.pts.length < 2) continue;
                    const oMass = other.mass || 0;
                    const oR = other.r || (10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, oMass))));
                    const hitR = 0.62 * meR + 0.90 * oR;
                    const startP = (oMass < meMass && other.pts.length > 8) ? 4 : 0;
                    const stepP = other.pts.length > 40 ? 4 : 2;
                    for (let p = startP; p < other.pts.length; p += stepP) {
                        const c = Math.hypot(other.pts[p] - px, other.pts[p + 1] - py) - hitR;
                        if (c < minClr) minClr = c;
                    }
                }
            }
            return minClr;
        };

        // Hard Evade (preserves v3.9.16 geometry + stronger early wall-pinch escape)
        if (primaryDanger >= 2 || headingDanger >= 3 || closeEmergency) {
            let maxTurnRad = 0.78;
            if (raycastDanger >= 4 || closeEmergency) {
                maxTurnRad = (minSkinDist < 52 || minEnemyDist < 52) ? 1.45 : ((meMass > 800) ? 1.15 : 1.35);
            } else if (raycastDanger === 3) {
                maxTurnRad = (meMass > 800) ? 1.08 : 1.15;
            }
            const rawCandidates = [0, 0.28, -0.28, 0.55, -0.55, 0.82, -0.82, 1.12, -1.12, 1.45, -1.45, 1.75, -1.75];
            const candidateDeltas = [];
            for (const d of rawCandidates) {
                if (Math.abs(d) <= maxTurnRad + 0.05) {
                    candidateDeltas.push(Math.max(-maxTurnRad, Math.min(maxTurnRad, d)));
                }
            }
            const dangerWeights = [0.0, 4.2, 16.0, 38.0, 85.0];
            let minCost = 999999;
            let safestAngle = targetAngle;
            const rawPrevSign = (state.lastEvadeTime && (nowMs - state.lastEvadeTime < 1500)) ? (state.lastEvadeSign || 0) : 0;
            let prevSign = (rawPrevSign !== 0 && (Math.abs(enemyRel) < 0.30 || Math.sign(enemyRel) !== rawPrevSign)) ? rawPrevSign : 0;
            if (prevSign !== 0) {
                let prevSideMinD = 4;
                for (const pd of candidateDeltas) {
                    if (pd !== 0 && Math.sign(pd) === prevSign) {
                        const pds = checkRaySafety(currentHeading + pd);
                        if (pds < prevSideMinD) prevSideMinD = pds;
                    }
                }
                if (prevSideMinD >= 4) {
                    prevSign = 0;
                }
            }
            const needStrongEvade = (minEnemyDist < 160 || headingDanger >= 2 || raycastDanger >= 3 || closeEmergency);
            for (const delta of candidateDeltas) {
                const testAngle = currentHeading + delta;
                let dScore = checkRaySafety(testAngle);
                const absDelta = Math.abs(delta);
                if (absDelta >= 0.70) {
                    const midDanger = checkRaySafety(currentHeading + delta * 0.5);
                    if (midDanger >= 2) {
                        dScore = Math.max(dScore, midDanger);
                    }
                }
                candDebug[Math.round(delta * 180 / Math.PI)] = dScore;
                const dangerCost = dangerWeights[dScore] || 0.0;
                const angleDiff = Math.abs(wrapAngle(testAngle - targetAngle));
                const enemyClearance = Math.abs(wrapAngle(testAngle - enemyBearing));
                let towardEnemyPen = (minSkinDist < 150 && enemyClearance < 1.35) ? ((1.35 - enemyClearance) * 4.2) : 0.0;
                if (minSkinDist < 110 && delta !== 0 && Math.sign(delta) === Math.sign(enemyRel)) {
                    const sideFactor = Math.max(0.0, Math.min(1.0, (Math.abs(enemyRel) - 0.15) / 0.45)) * Math.max(0.0, Math.min(1.0, (2.4 - Math.abs(enemyRel)) / 0.6));
                    towardEnemyPen += 16.5 * sideFactor * Math.min(1.0, absDelta / 0.55);
                }
                const flipPenalty = (prevSign !== 0 && delta !== 0 && Math.sign(delta) !== prevSign) ? ((minSkinDist < 90 || raycastDanger >= 3) ? 19.0 : 5.5) : 0.0;
                let shallowPenalty = 0.0;
                if (needStrongEvade && absDelta < 0.45) {
                    if (dScore >= 1) shallowPenalty = 15.0;
                    else if (headingDanger >= 3) shallowPenalty = 5.2;
                }
                const closeClearancePen = (dScore >= 3) ? Math.max(0.0, (55.0 - getCloseClearance(testAngle)) * 0.35) : 0.0;
                const trapPenalty = (primaryDanger >= 3 && angleDiff < 0.70) ? 5.0 : ((primaryDanger === 2 && angleDiff < 0.45) ? 2.5 : 0.0);
                const outCos = (distFromCenter > safeRadius - 120) ? ((hx * Math.cos(testAngle) + hy * Math.sin(testAngle)) / (distFromCenter || 1)) : -1.0;
                let wallPenalty = (outCos > 0) ? (3.8 * outCos) : 0.0;
                if (distFromCenter > arenaRadius - 210 && outCos > -0.25) {
                    const borderUrgency = (distFromCenter - (arenaRadius - 210)) / 210.0;
                    wallPenalty += (outCos + 0.25) * (26.0 + 40.0 * borderUrgency);
                }
                const goalWeight = (closeEmergency || raycastDanger >= 3 || minEnemyDist < 140) ? 0.15 : 0.75;
                const cost = dangerCost + closeClearancePen + towardEnemyPen + shallowPenalty + trapPenalty + flipPenalty + goalWeight * angleDiff + 0.22 * absDelta + wallPenalty;
                if (cost < minCost) {
                    minCost = cost;
                    safestAngle = testAngle;
                }
            }
            const rawDiff = wrapAngle(safestAngle - currentHeading);
            const clampedDiff = Math.max(-maxTurnRad, Math.min(maxTurnRad, rawDiff));
            safestAngle = currentHeading + clampedDiff;
            if (Math.abs(clampedDiff) >= 0.09) {
                raycastPanicked = true;
                raycastDeltaDeg = Math.round(clampedDiff * 180 / Math.PI);
                state.evadeLockAngle = safestAngle;
                state.evadeLockUntil = nowMs + ((minEnemyDist < 140) ? 320 : 480);
                state.lastEvadeSign = Math.sign(clampedDiff);
                state.lastEvadeTime = nowMs;
            }
            targetAngle = safestAngle;
        }

        // 6. High-Tempo Safe Sprint Boost Engine
        const minClusterForBoost = (meMass >= 1400) ? 55 : ((meMass >= 700) ? 35 : 18);
        const safeEnemyDistForBoost = Math.max(235, Math.min(270, 210 + meMass * 0.03)) + Math.max(0, latencyMs - 80) * 0.35;
        const maxBoostDist = (bestCluster && bestCluster.mass >= 120) ? 460 : 340;
        const clusterAlignCos = bestCluster ? Math.cos(Math.atan2(bestCluster.y - hy, bestCluster.x - hx) - currentHeading) : -1.0;

        const clusterBoost = Boolean(
            bestCluster &&
            isPathSafe &&
            meMass >= 75 &&
            bestCluster.mass >= minClusterForBoost &&
            clusterAlignCos > 0.78 &&
            primaryDanger === 0 &&
            headingDanger === 0 &&
            minEnemyDist > safeEnemyDistForBoost &&
            bestCluster.dist > 32 &&
            bestCluster.dist <= maxBoostDist &&
            distFromCenter < (safeRadius - 100)
        );

        const cruisingBoost = Boolean(
            !clusterBoost &&
            meMass >= 220 &&
            primaryDanger === 0 &&
            headingDanger === 0 &&
            minEnemyDist > (safeEnemyDistForBoost + 45) &&
            distFromCenter < (safeRadius - 160) &&
            aheadFoodVal >= 9
        );

        const shouldBoost = clusterBoost || cruisingBoost;
        const jsMs = Date.now() - jsT0;

        enemySnapList.sort((a, b) => a.d - b.d);
        blackBox.push({
            t: nowMs,
            dt: tickDtMs,
            js: Math.round(jsMs),
            x: Math.round(hx),
            y: Math.round(hy),
            m: Math.round(meMass),
            mr: Math.round(meR),
            hdg: Number(currentHeading.toFixed(2)),
            ang: Number((rawAng || 0).toFixed(2)),
            tgt: Number(targetAngle.toFixed(2)),
            ed: Math.round(minEnemyDist),
            sd: Math.round(minSkinDist),
            pD: primaryDanger,
            hD: headingDanger,
            ev: raycastDeltaDeg,
            lock: Boolean(state.evadeLockUntil && nowMs < state.evadeLockUntil),
            actualBoost: Boolean(state.actualBoost || me.boosting),
            cands: candDebug,
            en: enemySnapList.slice(0, 3)
        });
        if (blackBox.length > 80) blackBox.shift();

        return {
            is_dead: false,
            coins: currentCoins,
            len: currentLen,
            kills: currentKills,
            angle: targetAngle,
            mass: meMass,
            phase: phase,
            avoid_radius: avoidRadius,
            food_weight: foodWeight,
            cluster_weight: clusterWeight,
            enemy_dist: minEnemyDist,
            nearest_enemy: nearestEnemy,
            dist_center: distFromCenter,
            safe_radius: safeRadius,
            cluster_mass: bestCluster ? bestCluster.mass : 0,
            cluster_dist: bestCluster ? bestCluster.dist : 0,
            is_path_safe: isPathSafe,
            ahead_food_val: aheadFoodVal,
            safe_enemy_boost_dist: safeEnemyDistForBoost,
            cluster_boost: clusterBoost,
            cruising_boost: cruisingBoost,
            should_boost: shouldBoost,
            raycast_panicked: raycastPanicked,
            raycast_danger: raycastDanger,
            raycast_delta_deg: raycastDeltaDeg,
            hx: Math.round(hx),
            hy: Math.round(hy),
            arena_radius: arenaRadius,
            skin_dist: Math.round(minSkinDist),
            tick_dt_ms: tickDtMs,
            js_ms: Math.round(jsMs)
        };
    }

    return {
        update(dt) {
            totalTicks++;
            if (playerSnake.boosting) boostTicks++;

            if (world.time >= nextRadarTime) {
                nextRadarTime = world.time + radarIntervalSec;
                lastDecision = evaluate();

                if (!lastDecision.is_dead) {
                    const meMass = playerSnake.mass;
                    const now = world.time;

                    if (boostActive) {
                        const timeBoosting = now - boostStartTime;
                        const unsafeAbort = (
                            lastDecision.raycast_danger >= 1 ||
                            (lastDecision.enemy_dist != null && lastDecision.enemy_dist < 225) ||
                            lastDecision.dist_center > lastDecision.safe_radius - 60 ||
                            meMass < 24
                        );
                        if (unsafeAbort) {
                            boostActive = false;
                            boostCooldownUntil = now + 1.10;
                        } else if (timeBoosting >= 1.10) {
                            boostActive = false;
                            const stillSafe = (
                                lastDecision.enemy_dist > lastDecision.safe_enemy_boost_dist &&
                                lastDecision.raycast_danger === 0
                            );
                            boostCooldownUntil = now + (stillSafe ? 0.20 : 1.10);
                        } else if (!lastDecision.should_boost) {
                            boostActive = false;
                            boostCooldownUntil = now + 0.20;
                        }
                    } else if (lastDecision.should_boost && now >= boostCooldownUntil) {
                        boostActive = true;
                        boostStartTime = now;
                    }

                    latencyQueue.push({
                        applyAt: world.time + latencySec,
                        targetAngle: lastDecision.angle,
                        boost: boostActive
                    });
                }
            }

            while (latencyQueue.length > 0 && latencyQueue[0].applyAt <= world.time) {
                const cmd = latencyQueue.shift();
                if (Number.isFinite(cmd.targetAngle)) {
                    playerSnake.target = cmd.targetAngle;
                }
                playerSnake.boost = cmd.boost;
                state.actualBoost = cmd.boost;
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
        },

        getStats() {
            return {
                boostTicks,
                totalTicks,
                boostPct: totalTicks > 0 ? (100 * boostTicks / totalTicks) : 0
            };
        }
    };
}

module.exports = {
    createRadarController
};
