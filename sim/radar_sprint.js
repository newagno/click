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

        // 1. Food & drop scan (accurate own-guild 2x valuation, noBonus trail fix, arena-wide drops)
        let foodFx = 0;
        let foodFy = 0;
        let aheadFoodVal = 0;
        const drops = [];
        const isEarlyPhase = (meMass < 220);

        if (world.food && world.food.length > 0) {
            for (const f of world.food) {
                if (f.dead) continue;
                const dx = f.x - hx;
                const dy = f.y - hy;
                const distSq = dx * dx + dy * dy;
                if (distSq < 1) continue;
                if (f.natural !== false && distSq > 774400) continue; // > 880px natural skip fast
                if (f.natural === false && f.noBonus && distSq > 48400) continue; // > 220px trail skip fast
                if (f.natural === false && !f.noBonus && distSq > 4410000) continue; // > 2100px drop skip fast

                const dist = Math.sqrt(distSq);
                const ux = dx / dist;
                const uy = dy / dist;
                const cosAngle = ux * headingX + uy * headingY;

                // Skip behind-head cheap natural coins and own/enemy boost trails
                if (dist < 65 && cosAngle < -0.10 && (f.natural !== false || f.noBonus)) continue;

                const isMyGuildCoin = (f.type === myGuild);
                const isOwnBonus = (isMyGuildCoin && !f.noBonus);
                const coinVal = (f.v || 1) * (isOwnBonus ? 2.0 : 1.0);

                if (dist <= 420 && cosAngle > 0.60) {
                    aheadFoodVal += coinVal;
                }

                if (dist <= 860) {
                    let valWeight;
                    if (f.natural === false) {
                        if (f.noBonus) {
                            // Never let own boost trail pull the snake backwards
                            valWeight = (dist < 180 && cosAngle > 0.35) ? 0.9 : 0.2;
                        } else {
                            // Uncap rich death drops so big carcasses strongly outrank single coins
                            valWeight = Math.min(26.0, coinVal * 1.50);
                        }
                    } else {
                        const guildMult = isOwnBonus ? (isEarlyPhase ? 4.8 : 4.6) : 1.0;
                        valWeight = guildMult * (f.v || 1);
                    }
                    let alignMult = Math.max(0.55, 1.0 + 0.62 * cosAngle);
                    if (dist < 175 && cosAngle > 0.68) alignMult *= 2.40;
                    // Avoid orbiting tiny side coins inside turn-circle deadzone at high speed/mass
                    if (f.natural !== false && coinVal <= 2 && dist < (me.boosting ? 115 : 80) && cosAngle < 0.30) {
                        alignMult *= 0.18;
                    }
                    const effDist = dist * (dist + 35.0);
                    const force = (valWeight * alignMult) / effDist;
                    foodFx += ux * force;
                    foodFy += uy * force;
                }

                if (f.natural === false && ((!f.noBonus && dist <= 2050) || (f.noBonus && isEarlyPhase && dist <= 200))) {
                    const effectiveVal = (f.v || 1) * (isOwnBonus ? 2.2 : 1.0);
                    drops.push({ x: f.x, y: f.y, v: effectiveVal, dist: dist });
                }
            }
        }

        // 2. Chained BFS clustering of drops (65px linkage, arena-wide rich carcass chaining)
        let clusterFx = 0;
        let clusterFy = 0;
        let bestCluster = null;
        const minClusterMass = isEarlyPhase ? 21 : 14;

        if (drops.length >= 2) {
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
                        if (ddx > 65 || ddx < -65) continue;
                        const ddy = dItem.y - drops[j].y;
                        if (ddy > 65 || ddy < -65) continue;
                        if (ddx * ddx + ddy * ddy <= 4225) {
                            visited[j] = 1;
                            queue.push(j);
                        }
                    }
                }

                if (cMass >= minClusterMass && (cCount >= 3 || cMass >= 22)) {
                    const cxDrop = 0.35 * (sumX / cMass) + 0.65 * nearestX;
                    const cyDrop = 0.35 * (sumY / cMass) + 0.65 * nearestY;
                    const cDist = Math.hypot(cxDrop - hx, cyDrop - hy);
                    if (isEarlyPhase && cDist > 550 && cMass < 55) continue;
                    if (!isEarlyPhase && ((cDist > 1350 && cMass < 50) || (cDist > 750 && cMass < 24))) continue;
                    const cAngle = Math.atan2(cyDrop - hy, cxDrop - hx);
                    const cCos = Math.cos(cAngle - currentHeading);
                    const dirBonus = 1.0 + 0.40 * cCos;
                    const stickyBonus = (state.lastClusterX !== undefined && Math.hypot(cxDrop - state.lastClusterX, cyDrop - state.lastClusterY) < 120) ? 1.35 : 1.0;
                    const distPow = isEarlyPhase ? 0.85 : 0.72;
                    const cScore = (Math.pow(cMass, 1.22) * dirBonus * stickyBonus) / Math.max(45, Math.pow(cDist, distPow));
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

        // Corridor safety check to bestCluster (perpendicular lane clearance instead of overly wide cone)
        let isPathSafe = true;
        if (bestCluster) {
            const pathAngle = Math.atan2(bestCluster.y - hy, bestCluster.x - hx);
            const pathUx = Math.cos(pathAngle);
            const pathUy = Math.sin(pathAngle);
            const maxCheckDist = Math.min(bestCluster.dist, 340);
            for (const other of world.snakes.values()) {
                if (other.id === me.id || !other.alive || other.guild === myGuild) continue;
                if (!other.pts || other.pts.length < 2) continue;
                const oR = other.r || (10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, other.mass || 0))));
                const laneHalfWidth = meR + oR + 52;
                const step = other.pts.length > 40 ? 4 : 2;
                for (let p = 0; p < other.pts.length; p += step) {
                    const rx = other.pts[p] - hx;
                    const ry = other.pts[p + 1] - hy;
                    const fwd = rx * pathUx + ry * pathUy;
                    if (fwd < -15 || fwd > maxCheckDist) continue;
                    const perp = Math.abs(-rx * pathUy + ry * pathUx);
                    if (perp < laneHalfWidth) {
                        isPathSafe = false;
                        break;
                    }
                }
                if (!isPathSafe) break;
            }
        }

        // 3. Enemy avoidance (skin-to-skin + top-3 body segments + RTT predictive head repulsion + directional clearances)
        const tau = latencySec;
        const avoidRadius = (meMass < 120) ? 275 : ((meMass < 250) ? 250 : Math.max(205, Math.min(255, 182 + meMass * 0.04)));
        let avoidFx = 0;
        let avoidFy = 0;
        let minEnemyDist = 9999;
        let minSkinDist = 9999.0;
        let minFrontEnemyDist = 9999;
        let minSideEnemyDist = 9999;
        let minConvergingHeadDist = 9999;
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
            const isHeavierOrEqual = (otherMass >= meMass * 0.90);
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
                if (segCos > 0.15 && odist < minFrontEnemyDist) {
                    minFrontEnemyDist = odist;
                }
                if (segCos > -0.25 && odist < minSideEnemyDist) {
                    minSideEnemyDist = odist;
                }

                let headMultiplier = 1.0;
                if (p === 0) {
                    headMultiplier = (isHeavierOrEqual && meMass < 250) ? 4.3 : (isHeavierOrEqual ? 3.4 : 2.6);
                    if (other.boosting) headMultiplier *= 1.30;
                }
                if (p === 0 && other.pts.length >= 4) {
                    const evx = ox - other.pts[2];
                    const evy = oy - other.pts[3];
                    const evNorm = Math.hypot(evx, evy) || 1.0;
                    const uxE = evx / evNorm;
                    const uyE = evy / evNorm;
                    const appCos = ((hx - ox) / (odist || 1)) * uxE + ((hy - oy) / (odist || 1)) * uyE;
                    if (appCos > 0.2) headMultiplier *= (1.0 + 0.70 * appCos);
                    if (appCos > 0.25 && segCos > -0.15 && odist < minConvergingHeadDist) {
                        minConvergingHeadDist = odist;
                    }

                    // Predictive head repulsion in potential field (strong for heavier/early heads, lighter when dominant)
                    if (odist < avoidRadius + 50 && appCos > -0.15) {
                        const eSpeed = other.boosting ? 340 : 170;
                        const predLead = eSpeed * (tau + 0.12);
                        const pex = ox + uxE * predLead;
                        const pey = oy + uyE * predLead;
                        const pdist = Math.hypot(hx - pex, hy - pey);
                        if (pdist < avoidRadius * 0.92 && pdist > 1) {
                            const pSkin = Math.max(14.0, pdist - (meR + oR) * 0.85);
                            const predWeight = isHeavierOrEqual ? (meMass < 250 ? 0.85 : 0.72) : (meMass >= 350 ? 0.28 : 0.45);
                            const pForce = (105.0 * headMultiplier * predWeight) / (pSkin * pSkin);
                            avoidFx += ((hx - pex) / pdist) * pForce;
                            avoidFy += ((hy - pey) / pdist) * pForce;
                        }
                    }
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

        // Long-range cluster magnet (strong carcass chaining across arena; no unsafe dives while tiny < 120 mass)
        if (bestCluster && bestCluster.dist > 36 && (isPathSafe || meMass >= 120)) {
            const cDist = bestCluster.dist;
            const cappedMass = Math.min(bestCluster.mass, 650);
            const safetyDamp = isPathSafe ? (minEnemyDist < 150 ? 0.75 : (isEarlyPhase ? 1.35 : 2.10)) : (minEnemyDist > 175 ? 0.58 : 0.24);
            const denom = isEarlyPhase ? (cDist * (98.0 + 0.26 * cDist)) : (cDist * (68.0 + 0.14 * cDist));
            const cForce = (cappedMass / denom) * safetyDamp;
            clusterFx = ((bestCluster.x - hx) / cDist) * cForce;
            clusterFy = ((bestCluster.y - hy) / cDist) * cForce;
        }

        // 4. Arena wall repulsion + gentle rich-core bias when drifting near outer rim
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
        } else if (!isEarlyPhase && distFromCenter > arenaRadius * 0.72 && (!bestCluster || bestCluster.dist > 450)) {
            // Subtle pull back toward the active inner 72% ring where bots & death drops cluster
            const coreForce = ((distFromCenter - arenaRadius * 0.72) / 560) * 0.06;
            wallFx = -(hx / (distFromCenter || 1)) * coreForce;
            wallFy = -(hy / (distFromCenter || 1)) * coreForce;
        }

        // 5. 3-phase sprint weights (safe early ramp < 250, high-yield Phase 2/3 scoring)
        let phase = state.phase || 1;
        if (meMass < 240) phase = 1;
        else if (phase === 3 && meMass < 1100) phase = 2;
        else if (phase !== 3 && meMass >= 1250) phase = 3;
        else if (phase === 1 && meMass >= 250) phase = 2;
        state.phase = phase;

        let foodWeight = 1.08;
        let clusterWeight = 2.20;
        if (phase === 3) {
            foodWeight = 2.60 + Math.min(0.70, Math.max(0, meMass - 1250) * 0.0007);
            clusterWeight = 5.0;
        } else if (phase === 2) {
            foodWeight = 1.95;
            clusterWeight = 4.0;
        } else if (meMass < 100) {
            foodWeight = 0.90;
            clusterWeight = 1.60;
        } else if (meMass < 150) {
            foodWeight = 0.98;
            clusterWeight = 1.90;
        }

        if (meMass < 250) {
            if (minEnemyDist < 120) {
                foodWeight *= 0.40;
                clusterWeight *= 0.12;
            } else if (minEnemyDist < 180) {
                foodWeight *= 0.68;
                clusterWeight *= 0.32;
            }
        } else if (minEnemyDist < 115) {
            foodWeight *= 0.45;
            clusterWeight *= 0.15;
        } else if (minEnemyDist < 170) {
            foodWeight *= 0.72;
            clusterWeight *= 0.38;
        }

        const avoidWeight = (meMass < 120) ? 6.5 : ((meMass < 250) ? 5.8 : 5.0);
        const finalX = foodFx * foodWeight + clusterFx * clusterWeight + avoidFx * avoidWeight + wallFx * 7.5;
        const finalY = foodFy * foodWeight + clusterFy * clusterWeight + avoidFy * avoidWeight + wallFy * 7.5;
        let targetAngle = Math.atan2(finalY, finalX);

        // Non-saturated whisker raycaster anchored at (hx, hy)
        const checkRaySafety = (angle, boostRef = me.boosting) => {
            const maxR = arenaRadius - 1.5 * meR;
            const maxRSq = maxR * maxR;
            const speedMult = boostRef ? (1.28 + tau * 0.42) : (1.14 + tau * 0.30);
            const rayDists = [
                (meR + 11) * (boostRef ? 1.22 : 1.14),
                (2.2 * meR + 24) * speedMult,
                (3.4 * meR + 48) * speedMult,
                (4.6 * meR + 82) * speedMult
            ];
            for (let i = 0; i < rayDists.length; i++) {
                const d = rayDists[i];
                const danger = rayDists.length - i;
                const spread = (i <= 1) ? [-0.38, -0.19, 0, 0.19, 0.38] : ((i === 2) ? [-0.22, 0, 0.22] : [-0.15, 0, 0.15]);
                for (let sIdx = 0; sIdx < spread.length; sIdx++) {
                    const a = angle + spread[sIdx];
                    const px = hx + Math.cos(a) * d;
                    const py = hy + Math.sin(a) * d;
                    if (px * px + py * py > maxRSq) return danger;

                    for (const other of world.snakes.values()) {
                        if (other.id === me.id || !other.alive) continue;
                        if (other.guild === myGuild) continue;
                        if (!other.pts || other.pts.length < 2) continue;

                        const otherMass = other.mass || 0;
                        const otherR = other.r || (10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, otherMass))));
                        const earlyHeadPad = (i >= 1 && meMass < 220 && otherMass >= meMass * 0.90) ? 5 : 0;
                        const hitDist = otherR + meR + (spread[sIdx] === 0 ? 11 : 8) + earlyHeadPad;
                        const hitDistSq = hitDist * hitDist;
                        const headHitDist = (meMass < 180 && otherMass >= meMass * 0.95) ? (hitDist + 10) : hitDist;
                        const headHitDistSq = headHitDist * headHitDist;

                        // Vector head extrapolation (bounded RTT lead on outer rings i>=1 to prevent i=0 saturation)
                        if (other.pts.length >= 4) {
                            const ehx = other.pts[0];
                            const ehy = other.pts[1];
                            const edist = Math.hypot(ehx - hx, ehy - hy);
                            if (edist < 310) {
                                let vx = ehx - other.pts[2];
                                let vy = ehy - other.pts[3];
                                const vNorm = Math.hypot(vx, vy) || 1.0;
                                vx /= vNorm;
                                vy /= vNorm;
                                const appCosRay = ((hx - ehx) / (edist || 1)) * vx + ((hy - ehy) / (edist || 1)) * vy;
                                if (appCosRay > -0.32) {
                                    const baseLead = Math.max(26.0, Math.min(54.0, edist * 0.28)) * (1.0 + 0.30 * Math.max(0, appCosRay));
                                    const p1x = ehx + vx * (0.5 * baseLead) - px;
                                    const p1y = ehy + vy * (0.5 * baseLead) - py;
                                    if (p1x * p1x + p1y * p1y < headHitDistSq) return danger;
                                    if (i >= 1) {
                                        const enemySpeed = other.boosting ? 340 : 170;
                                        const leadL = baseLead + enemySpeed * tau * 0.70;
                                        const p2x = ehx + vx * leadL - px;
                                        const p2y = ehy + vy * leadL - py;
                                        if (p2x * p2x + p2y * p2y < headHitDistSq) return danger;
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
        const closeEmergency = (minSkinDist < 48 && raycastDanger >= 1);
        const candDebug = {};

        const getCloseClearance = (angle) => {
            let minClr = 120.0;
            const probes = [34.0, 64.0, 96.0];
            for (let pi = 0; pi < 3; pi++) {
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
                    const fatalHead = (oMass >= meMass * 0.90);
                    if (fatalHead && other.pts.length >= 4) {
                        const ehx = other.pts[0];
                        const ehy = other.pts[1];
                        const vx = ehx - other.pts[2];
                        const vy = ehy - other.pts[3];
                        const vNorm = Math.hypot(vx, vy) || 1.0;
                        const eLead = (other.boosting ? 340 : 170) * (tau + 0.08);
                        const cHead = Math.hypot((ehx + (vx / vNorm) * eLead) - px, (ehy + (vy / vNorm) * eLead) - py) - (hitR + 4.0);
                        if (cHead < minClr) minClr = cHead;
                    }
                    const startP = (!fatalHead && other.pts.length > 8) ? 4 : 0;
                    const stepP = other.pts.length > 40 ? 4 : 2;
                    for (let p = startP; p < other.pts.length; p += stepP) {
                        const c = Math.hypot(other.pts[p] - px, other.pts[p + 1] - py) - hitR;
                        if (c < minClr) minClr = c;
                    }
                }
            }
            return minClr;
        };

        // Hard Evade: Wide-angle U-turn visibility (up to ±2.65 rad + targetAngle) + wall-arc symmetry & flip-lock
        if (primaryDanger >= 2 || headingDanger >= 3 || closeEmergency) {
            let maxEvalRad = 1.45;
            let maxCmdRad = 1.15;
            if (raycastDanger >= 4 || closeEmergency) {
                maxEvalRad = 2.65;
                maxCmdRad = 2.40;
            } else if (raycastDanger === 3) {
                maxEvalRad = 2.65;
                maxCmdRad = 1.85;
            }
            const rawCandidates = [0, 0.28, -0.28, 0.55, -0.55, 0.82, -0.82, 1.12, -1.12, 1.45, -1.45, 1.80, -1.80, 2.20, -2.20, 2.65, -2.65];
            const candidateDeltas = [];
            for (const d of rawCandidates) {
                if (Math.abs(d) <= maxEvalRad + 0.05) {
                    candidateDeltas.push(Math.max(-maxEvalRad, Math.min(maxEvalRad, d)));
                }
            }
            // Include targetAngle itself if within maxEvalRad and not already near a grid candidate
            const tgtDelta = wrapAngle(targetAngle - currentHeading);
            if (Math.abs(tgtDelta) <= maxEvalRad && !candidateDeltas.some(d => Math.abs(d - tgtDelta) < 0.14)) {
                candidateDeltas.push(tgtDelta);
            }

            const dangerWeights = [0.0, 4.2, 16.0, 38.0, 85.0];
            let minCost = 999999;
            let safestAngle = targetAngle;

            // Pre-score all candidates so flip-guard sees both sides across full wide fan
            const candScores = [];
            let allSaturated = true;
            for (const delta of candidateDeltas) {
                const testAngle = currentHeading + delta;
                let dScore = checkRaySafety(testAngle);
                const absDelta = Math.abs(delta);
                let midPen = 0.0;
                if (absDelta >= 0.70) {
                    const midDanger = checkRaySafety(currentHeading + delta * 0.5);
                    if (midDanger >= 4) {
                        dScore = Math.max(dScore, 4);
                    } else if (midDanger === 3) {
                        midPen += 4.5;
                    }
                }
                if (dScore < 3) allSaturated = false;
                const clr = (dScore >= 3) ? getCloseClearance(testAngle) : 120.0;
                candDebug[Math.round(delta * 180 / Math.PI)] = dScore;
                candScores.push({ delta, testAngle, dScore, midPen, clr });
            }

            const sinceLastEvadeMs = state.lastEvadeTime ? (nowMs - state.lastEvadeTime) : 99999;
            const rawPrevSign = (sinceLastEvadeMs < 1500) ? (state.lastEvadeSign || 0) : 0;
            const nearBorder = (distFromCenter > arenaRadius - 250);
            const activeMidTurn = (rawPrevSign !== 0 && ((sinceLastEvadeMs < 350 && raycastDanger >= 3) || (nearBorder && sinceLastEvadeMs < 1100)));
            let prevSign = (rawPrevSign !== 0 && (activeMidTurn || Math.abs(enemyRel) < 0.35 || Math.sign(enemyRel) !== rawPrevSign)) ? rawPrevSign : 0;
            if (prevSign !== 0) {
                let prevSideMinD = 4;
                let otherSideMinD = 4;
                let prevSideMaxClr = -999;
                let otherSideMaxClr = -999;
                for (const cs of candScores) {
                    if (cs.delta === 0) continue;
                    if (Math.sign(cs.delta) === prevSign) {
                        if (cs.dScore < prevSideMinD) prevSideMinD = cs.dScore;
                        if (cs.clr > prevSideMaxClr) prevSideMaxClr = cs.clr;
                    } else {
                        if (cs.dScore < otherSideMinD) otherSideMinD = cs.dScore;
                        if (cs.clr > otherSideMaxClr) otherSideMaxClr = cs.clr;
                    }
                }
                // Preserve prevSign when BOTH sides saturate at 4; unlock mid-turn only if opposite side actually has dScore < 4
                const unlockOther = nearBorder
                    ? (otherSideMinD <= 1 && prevSideMinD >= 4)
                    : ((otherSideMinD < 4) || (!activeMidTurn && otherSideMaxClr > prevSideMaxClr + 18.0));
                if (prevSideMinD >= 4 && unlockOther) {
                    prevSign = 0;
                }
            }

            const needStrongEvade = (minEnemyDist < 160 || headingDanger >= 2 || raycastDanger >= 3 || closeEmergency);
            for (const cs of candScores) {
                const { delta, testAngle, dScore, midPen, clr } = cs;
                const absDelta = Math.abs(delta);
                const dangerCost = dangerWeights[dScore] || 0.0;
                const angleDiff = Math.abs(wrapAngle(testAngle - targetAngle));
                const enemyClearance = Math.abs(wrapAngle(testAngle - enemyBearing));
                let towardEnemyPen = (minSkinDist < 150 && enemyClearance < 1.35) ? ((1.35 - enemyClearance) * 4.2) : 0.0;
                if (minSkinDist < 110 && delta !== 0 && Math.sign(delta) === Math.sign(enemyRel)) {
                    const sideFactor = Math.max(0.0, Math.min(1.0, (Math.abs(enemyRel) - 0.15) / 0.45)) * Math.max(0.0, Math.min(1.0, (2.4 - Math.abs(enemyRel)) / 0.6));
                    towardEnemyPen += 16.5 * sideFactor * Math.min(1.0, absDelta / 0.55);
                }
                const flipWeight = nearBorder ? 38.0 : ((minSkinDist < 90 || raycastDanger >= 3) ? 19.0 : 5.5);
                const flipPenalty = (prevSign !== 0 && delta !== 0 && Math.sign(delta) !== prevSign) ? flipWeight : 0.0;
                let shallowPenalty = 0.0;
                if (needStrongEvade && absDelta < 0.45) {
                    if (dScore >= 1) shallowPenalty = 15.0;
                    else if (headingDanger >= 3) shallowPenalty = 5.2;
                }
                const straightIntoDangerPen = (absDelta < 0.20 && headingDanger >= 4) ? 22.0 : 0.0;
                const clrWeight = allSaturated ? 0.55 : 0.35;
                const closeClearancePen = (dScore >= 3) ? Math.max(0.0, (55.0 - clr) * clrWeight) : 0.0;
                const trapPenalty = (primaryDanger >= 3 && angleDiff < 0.70) ? 5.0 : ((primaryDanger === 2 && angleDiff < 0.45) ? 2.5 : 0.0);
                const outCos = (distFromCenter > safeRadius - 120) ? ((hx * Math.cos(testAngle) + hy * Math.sin(testAngle)) / (distFromCenter || 1)) : -1.0;
                let wallPenalty = (outCos > 0) ? (3.8 * outCos) : 0.0;
                if (distFromCenter > arenaRadius - 240 && outCos > -0.25) {
                    const borderUrgency = (distFromCenter - (arenaRadius - 240)) / 240.0;
                    wallPenalty += (outCos + 0.25) * (28.0 + 48.0 * borderUrgency);
                }
                // Penalize wide turns whose sweep arc passes outward toward the arena border (prevents ±138° border oscillation)
                if (nearBorder && absDelta >= 0.70) {
                    const midAng = currentHeading + delta * 0.5;
                    const midOutCos = (hx * Math.cos(midAng) + hy * Math.sin(midAng)) / (distFromCenter || 1);
                    if (midOutCos > 0.15) {
                        wallPenalty += midOutCos * (42.0 + 55.0 * Math.max(0, (distFromCenter - (arenaRadius - 250)) / 250.0));
                    }
                }
                const goalWeight = (closeEmergency || raycastDanger >= 3 || minEnemyDist < 140) ? 0.15 : 0.75;
                const deltaWeight = allSaturated ? 0.08 : 0.22;
                const cost = dangerCost + midPen + closeClearancePen + towardEnemyPen + shallowPenalty + straightIntoDangerPen + trapPenalty + flipPenalty + goalWeight * angleDiff + deltaWeight * absDelta + wallPenalty;
                if (cost < minCost) {
                    minCost = cost;
                    safestAngle = testAngle;
                }
            }
            const rawDiff = wrapAngle(safestAngle - currentHeading);
            const clampedDiff = Math.max(-maxCmdRad, Math.min(maxCmdRad, rawDiff));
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

        // 6. High-Utilization Safe Sprint Boost Engine (directional clearance + mass-aware ramp & decay-aware cruising)
        const headingOutCos = (hx * headingX + hy * headingY) / (distFromCenter || 1);
        const targetOutCos = (hx * Math.cos(targetAngle) + hy * Math.sin(targetAngle)) / (distFromCenter || 1);
        const wallSafeForBoost = (
            distFromCenter < (safeRadius - 60) ||
            (distFromCenter < (arenaRadius - 250) && headingOutCos < 0.05 && targetOutCos < -0.05) ||
            (distFromCenter < (arenaRadius - 210) && headingOutCos < -0.18 && targetOutCos < -0.18)
        );

        const rttPad = Math.max(0, latencyMs - 80) * 0.35;
        const safeFrontBoostDist = Math.max(195, Math.min(238, 180 + meMass * 0.02)) + rttPad;
        const safeSideBoostDist = Math.max(145, Math.min(178, 132 + meMass * 0.018)) + rttPad * 0.7;
        const safeEnemyDistForBoost = safeFrontBoostDist;

        const enemySafeForCluster = (
            minFrontEnemyDist > safeFrontBoostDist &&
            minSideEnemyDist > safeSideBoostDist &&
            minEnemyDist > 112 &&
            minConvergingHeadDist > (safeFrontBoostDist + 20)
        );
        const cruisePad = (meMass >= 360) ? 6 : 16;
        const enemySafeForCruise = (
            minFrontEnemyDist > (safeFrontBoostDist + cruisePad) &&
            minSideEnemyDist > (safeSideBoostDist + (meMass >= 360 ? 4 : 12)) &&
            minEnemyDist > 118 &&
            minConvergingHeadDist > (safeFrontBoostDist + 28)
        );

        const minClusterForBoost = (meMass >= 1200) ? 18 : ((meMass >= 400) ? 14 : 21);
        const maxBoostDist = (bestCluster && bestCluster.mass >= 60) ? 1550 : 900;
        const clusterAlignCos = bestCluster ? Math.cos(Math.atan2(bestCluster.y - hy, bestCluster.x - hx) - currentHeading) : -1.0;

        // Evaluate boost-speed forward ray once to prevent immediate speedMult self-abort
        const boostHeadingDanger = me.boosting ? headingDanger : checkRaySafety(currentHeading, true);
        const boostTargetDanger = me.boosting ? primaryDanger : checkRaySafety(targetAngle, true);
        const boostRaySafeEnter = (primaryDanger === 0 && headingDanger === 0 && boostHeadingDanger <= 1 && boostTargetDanger <= 1);
        const boostRaySafeHold = (primaryDanger <= 1 && headingDanger <= 1);

        const clusterBoost = Boolean(
            bestCluster &&
            isPathSafe &&
            meMass >= 45 &&
            bestCluster.mass >= minClusterForBoost &&
            clusterAlignCos > (bestCluster.dist > 120 ? 0.56 : 0.64) &&
            boostRaySafeEnter &&
            enemySafeForCluster &&
            bestCluster.dist > 26 &&
            bestCluster.dist <= maxBoostDist &&
            wallSafeForBoost
        );

        // Protect early mass ramp (m < 220); once near decayFrom=400, unconditional open-corridor cruising boost
        const cruiseFoodOk = (meMass >= 360)
            ? true
            : (meMass >= 220 ? (aheadFoodVal >= 2) : (meMass >= 140 ? (aheadFoodVal >= 5) : (meMass >= 90 && aheadFoodVal >= 8)));

        const cruisingBoost = Boolean(
            !clusterBoost &&
            meMass >= 90 &&
            boostRaySafeEnter &&
            enemySafeForCruise &&
            wallSafeForBoost &&
            cruiseFoodOk
        );

        const shouldBoost = clusterBoost || cruisingBoost;
        const boostHold = Boolean(
            meMass >= 42 &&
            boostRaySafeHold &&
            wallSafeForBoost &&
            (
                (bestCluster && isPathSafe && bestCluster.mass >= minClusterForBoost && clusterAlignCos > 0.46 && bestCluster.dist > 22 && bestCluster.dist <= maxBoostDist && enemySafeForCluster) ||
                (meMass >= 210 && enemySafeForCruise && (meMass >= 350 || aheadFoodVal >= 2))
            )
        );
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
            front_enemy_dist: minFrontEnemyDist,
            side_enemy_dist: minSideEnemyDist,
            converging_head_dist: minConvergingHeadDist,
            wall_safe_boost: wallSafeForBoost,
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
            boost_hold: boostHold,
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
                        const unsafeAbort = (
                            lastDecision.raycast_danger >= 2 ||
                            (lastDecision.front_enemy_dist != null && lastDecision.front_enemy_dist < 190) ||
                            (lastDecision.side_enemy_dist != null && lastDecision.side_enemy_dist < 140) ||
                            (lastDecision.enemy_dist != null && lastDecision.enemy_dist < 110) ||
                            (lastDecision.converging_head_dist != null && lastDecision.converging_head_dist < 215) ||
                            !lastDecision.wall_safe_boost ||
                            meMass < 32
                        );
                        if (unsafeAbort) {
                            boostActive = false;
                            boostCooldownUntil = now + 0.25;
                        } else if (!lastDecision.should_boost && !lastDecision.boost_hold) {
                            boostActive = false;
                            boostCooldownUntil = now + 0.06;
                        }
                    } else if (lastDecision.should_boost && now >= boostCooldownUntil) {
                        boostActive = true;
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
