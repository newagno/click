/**
 * CryptoSnake Autonomous Simulation Engine (sim/engine.js)
 * Reverse-engineered from exact game client code (cryptosnake.min.js / snake_engine_dump.txt)
 * and verified against engine_physics_audit.txt.
 *
 * Fully deterministic when initialized with a PRNG seed.
 */

'use strict';

/**
 * 32-bit Mulberry PRNG
 * @param {number} a - Initial integer seed
 * @returns {() => number} Returns pseudo-random float in [0, 1)
 */
function mulberry32(a) {
    let state = (a >>> 0) || 1;
    return function() {
        let t = (state += 0x6D2B79F5) | 0;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const GUILDS = {
    eth: { id: 'eth', coin: 'ETH', guild: 'Гильдия Ethereum', hero: 'Виталик Бутерин', color: '#6F8CFF' },
    near: { id: 'near', coin: 'NEAR', guild: 'Гильдия NEAR', hero: 'Илья Полосухин', color: '#00EC97' },
    sol: { id: 'sol', coin: 'SOL', guild: 'Гильдия Solana', hero: 'Анатолий Яковенко', color: '#9945FF' }
};

const GUILD_IDS = ['eth', 'near', 'sol'];

const DEFAULTS = {
    radius: 2000,
    foodTarget: 800,
    bots: 32,
    friendlyFire: false,
    ownCoinMultiplier: 2,
    startMass: 10,
    baseSpeed: 170,
    boostSpeed: 340,
    boostCost: 7,
    minBoostMass: 14,
    deathDropShare: 0.75,
    killBounty: 0.15,
    coinLife: [45, 100],
    coinZone: 0.88,
    botEdge: 0.86,
    botRespawn: [1.5, 4.0],
    decayFrom: 400,
    decayRate: 0.01,
    botDecayFrom: 220,
    botDecayRate: 0.06,
    maxBigBots: 2,
    bigBotMass: 180,
    spawnShield: 2.5,
    dropLife: 75,
    trailLife: 25,
    maxDrops: 1200,
    cell: 96
};

const BOT_NAMES = [
    'hodl_mama', 'laser_eyes_21', 'stack_sats', 'orange_pill', 'sats_hunter',
    'diamond_hands', 'whale_watch', 'solana_surfer', 'validator_vova', 'phantom_pasha',
    'blockspace_bob', 'jupiter_jane', 'raydium_ray', 'shard_hunter', 'near_nomad',
    'aurora_dev', 'nightshade_nina', 'chain_sig', 'gm_anon', 'wagmi_wanda',
    'degen_dima', 'moon_misha', 'ape_anna', 'gas_fee_gleb', 'alpha_leak',
    'pump_petya', 'rekt_roma', 'fomo_fedya', 'bag_holder', 'ledger_lena',
    'cold_wallet', 'seed_phrase', 'mempool_max', 'block_42', 'fork_fox',
    'airdrop_artem', 'yield_yana', 'staker_sveta', 'halving_hanna', 'testnet_tolik'
];

const TWO_PI = 2 * Math.PI;

function normalizeAngle(a, b = 0) {
    let diff = (a - b) % TWO_PI;
    if (diff > Math.PI) diff -= TWO_PI;
    else if (diff < -Math.PI) diff += TWO_PI;
    return diff;
}

function radiusFor(mass) {
    return 10 + Math.min(26, 0.9 * Math.sqrt(Math.max(0, mass)));
}

function pointsLengthFor(mass) {
    return Math.min(320, Math.floor(8 + 0.24 * mass));
}

function foodRadius(val) {
    return Math.min(15, 4 + 2.2 * Math.sqrt(val));
}

function turnSpeed(r) {
    return 5.6 / (1 + (r - 12) / 34);
}

class SpatialGrid {
    constructor(radius, cell) {
        this.cell = cell;
        this.off = radius + 2 * cell;
        this.size = Math.ceil((2 * radius + 4 * cell) / cell);
        this.cells = new Array(this.size * this.size);
        for (let i = 0; i < this.cells.length; i++) {
            this.cells[i] = [];
        }
        this.used = [];
    }

    clear() {
        for (let i = 0; i < this.used.length; i++) {
            this.cells[this.used[i]].length = 0;
        }
        this.used.length = 0;
    }

    _c(pos) {
        const idx = Math.floor((pos + this.off) / this.cell);
        return idx < 0 ? 0 : idx >= this.size ? this.size - 1 : idx;
    }

    add(x, y, item, extra) {
        const cellIdx = this._c(y) * this.size + this._c(x);
        const list = this.cells[cellIdx];
        if (!list.length) this.used.push(cellIdx);
        list.push(item, extra);
    }

    query(x, y, radius, cb) {
        const minX = this._c(x - radius);
        const maxX = this._c(x + radius);
        const minY = this._c(y - radius);
        const maxY = this._c(y + radius);

        for (let cy = minY; cy <= maxY; cy++) {
            const rowOffset = cy * this.size;
            for (let cx = minX; cx <= maxX; cx++) {
                const list = this.cells[rowOffset + cx];
                for (let i = 0; i < list.length; i += 2) {
                    if (cb(list[i], list[i + 1]) === false) return;
                }
            }
        }
    }
}

const CANDIDATE_OFFSETS = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.3, -2.3];

function checkBotRay(world, bot, angle) {
    const hx = bot.pts[0];
    const hy = bot.pts[1];
    const safeArenaRadius = world.radius - 1.5 * bot.r;
    const safeArenaDistSq = safeArenaRadius * safeArenaRadius;
    const rayDistances = [
        bot.r + 14,
        2.4 * bot.r + 30,
        4 * bot.r + 60,
        5 * bot.r + 110
    ];

    for (let i = 0; i < rayDistances.length; i++) {
        const dist = rayDistances[i];
        const px = hx + Math.cos(angle) * dist;
        const py = hy + Math.sin(angle) * dist;
        const dangerLevel = rayDistances.length - i;

        if (px * px + py * py > safeArenaDistSq) {
            return dangerLevel;
        }

        let hit = false;
        world.segGrid.query(px, py, bot.r + 46, (otherSnake, segIdx) => {
            if (otherSnake === bot || !otherSnake.alive || otherSnake.shield) return;
            if (!world.cfg.friendlyFire && otherSnake.guild === bot.guild) return;
            const dx = otherSnake.pts[segIdx] - px;
            const dy = otherSnake.pts[segIdx + 1] - py;
            const hitDist = otherSnake.r + bot.r + 8;
            if (dx * dx + dy * dy < hitDist * hitDist) {
                hit = true;
                return false;
            }
        });

        if (hit) return dangerLevel;
    }
    return 0;
}

class World {
    constructor(options = {}) {
        const config = typeof options === 'number' ? { seed: options } : options;
        this.cfg = Object.assign({}, DEFAULTS, config);
        this.seed = typeof this.cfg.seed === 'number' ? this.cfg.seed : null;
        this.rng = this.seed !== null ? mulberry32(this.seed) : Math.random;

        this.radius = this.cfg.radius;
        this.snakes = new Map();
        this.alive = [];
        this.food = [];
        this.naturalFood = 0;
        this.nextId = 1;
        this.nextFood = 1;
        this.time = 0;
        this.events = [];
        this.respawns = [];
        this.botRoster = [];
        this.botExcluded = new Set();
        this.botReserved = new Set();
        this.segGrid = new SpatialGrid(this.radius, this.cfg.cell);
        this.foodGrid = new SpatialGrid(this.radius, this.cfg.cell);

        for (let i = 0; i < this.cfg.foodTarget; i++) {
            this.spawnFood();
        }
    }

    rand(min, max) {
        return min + this.rng() * (max - min);
    }

    randomPoint(maxDist) {
        const angle = this.rng() * TWO_PI;
        const dist = Math.sqrt(this.rng()) * maxDist;
        return [Math.cos(angle) * dist, Math.sin(angle) * dist];
    }

    spawnFood(x, y, value, guild, noBonus = false) {
        let natural = false;
        if (x === undefined) {
            [x, y] = this.randomPoint(this.radius * this.cfg.coinZone);
            value = this.rng() < 0.08 ? 2 : 1;
            guild = GUILD_IDS[(3 * this.rng()) | 0];
            natural = true;
        } else {
            const dist = Math.hypot(x, y);
            const maxR = 0.97 * this.radius;
            if (dist > maxR) {
                x *= maxR / dist;
                y *= maxR / dist;
            }
        }

        const foodItem = {
            id: this.nextFood++,
            x: x,
            y: y,
            v: value,
            type: guild,
            r: foodRadius(value),
            dead: false,
            natural: natural,
            noBonus: Boolean(noBonus),
            t: this.time
        };

        if (natural) {
            foodItem.life = this.rand(this.cfg.coinLife[0], this.cfg.coinLife[1]);
            this.naturalFood++;
        }

        this.food.push(foodItem);
        return foodItem;
    }

    findSpawn() {
        let bestPoint = [0, 0];
        let maxMinDistSq = -1;

        for (let attempt = 0; attempt < 24; attempt++) {
            const [candX, candY] = this.randomPoint(0.7 * this.radius);
            let minDistSq = Infinity;

            for (const snake of this.snakes.values()) {
                const pts = snake.pts;
                for (let i = 0; i < pts.length; i += 6) {
                    const dx = pts[i] - candX;
                    const dy = pts[i + 1] - candY;
                    const d2 = dx * dx + dy * dy;
                    if (d2 < minDistSq) minDistSq = d2;
                }
            }

            if (minDistSq > maxMinDistSq) {
                maxMinDistSq = minDistSq;
                bestPoint = [candX, candY];
            }
            if (minDistSq > 360000) break; // 600px safe distance
        }

        return bestPoint;
    }

    addSnake({ name, guild, bot = false, mass } = {}) {
        if (!GUILDS[guild]) {
            guild = GUILD_IDS[(3 * this.rng()) | 0];
        }
        mass = mass || this.cfg.startMass;
        const [spawnX, spawnY] = this.findSpawn();
        const spawnAngle = Math.atan2(-spawnY, -spawnX) + this.rand(-0.8, 0.8);

        const snake = {
            id: this.nextId++,
            name: String(name || 'игрок'),
            guild: guild,
            bot: bot,
            mass: mass,
            maxMass: mass,
            r: radiusFor(mass),
            angle: spawnAngle,
            target: spawnAngle,
            boost: false,
            boosting: false,
            pts: [],
            alive: true,
            coins: 0,
            kills: 0,
            born: this.time,
            dropAcc: 0,
            ai: null
        };

        const ptsCount = pointsLengthFor(mass);
        const segDist = 0.48 * snake.r;
        for (let i = 0; i < ptsCount; i++) {
            snake.pts.push(
                spawnX - Math.cos(spawnAngle) * segDist * i,
                spawnY - Math.sin(spawnAngle) * segDist * i
            );
        }

        this.snakes.set(snake.id, snake);
        return snake;
    }

    _botMass(isInitial) {
        const cfg = this.cfg;
        if (!isInitial) return cfg.startMass + 25 * this.rng();

        let bigBotCount = 0;
        for (const s of this.snakes.values()) {
            if (s.bot && s.mass > cfg.bigBotMass) bigBotCount++;
        }

        const roll = this.rng();
        if (roll < 0.12 && bigBotCount < cfg.maxBigBots) {
            return cfg.bigBotMass + 90 * this.rng();
        } else if (roll < 0.45) {
            return 50 + 90 * this.rng();
        } else {
            return cfg.startMass + 40 * this.rng();
        }
    }

    setBotRoster(roster, excluded = []) {
        this.botExcluded = new Set(
            excluded.filter(x => typeof x === 'string').map(x => x.trim().toLowerCase())
        );
        const taken = new Set(this.botExcluded);
        this.botRoster = [];

        const list = Array.isArray(roster) ? roster.slice(0, 96) : [];
        for (const item of list) {
            if (!item || typeof item.nick !== 'string' || !GUILD_IDS.includes(item.guild)) continue;
            const name = item.nick.trim();
            const lower = name.toLowerCase();
            if (/^[\p{L}\p{N}_. -]{1,16}$/u.test(name) && !taken.has(lower)) {
                taken.add(lower);
                this.botRoster.push({ name: name, guild: item.guild });
            }
        }
        this.botReserved = new Set(this.botRoster.map(x => x.name.toLowerCase()));
    }

    botName(guild, taken, botId) {
        const found = this.botRoster.find(x => x.guild === guild && !taken.has(x.name.toLowerCase()));
        if (found) return found.name;

        const available = BOT_NAMES.filter(x => !taken.has(x.toLowerCase()) && !this.botReserved.has(x.toLowerCase()));
        if (available.length) {
            return available[(this.rng() * available.length) | 0];
        }

        let name = 'bot_' + botId;
        let suffix = 0;
        while (taken.has(name.toLowerCase()) || this.botReserved.has(name.toLowerCase())) {
            name = 'bot_' + botId + '_' + (++suffix);
        }
        return name;
    }

    addBot(isInitial = false) {
        const guildCounts = { eth: 0, near: 0, sol: 0 };
        const taken = new Set(this.botExcluded);

        for (const s of this.snakes.values()) {
            if (s.bot) {
                guildCounts[s.guild]++;
                taken.add(s.name.toLowerCase());
            }
        }

        const sortedGuilds = GUILD_IDS.slice().sort((a, b) => (guildCounts[a] - guildCounts[b]) || (this.rng() - 0.5));
        const guild = sortedGuilds[0];
        const name = this.botName(guild, taken, this.nextId);

        return this.addSnake({
            name: name,
            guild: guild,
            bot: true,
            mass: this._botMass(isInitial)
        });
    }

    fillBots() {
        let currentBots = 0;
        for (const s of this.snakes.values()) {
            if (s.bot) currentBots++;
        }
        for (let i = currentBots; i < this.cfg.bots; i++) {
            this.addBot(currentBots === 0);
        }
    }

    setInput(snakeId, targetAngle, boost) {
        const snake = this.snakes.get(snakeId);
        if (snake && snake.alive) {
            if (Number.isFinite(targetAngle)) snake.target = targetAngle;
            snake.boost = Boolean(boost);
        }
    }

    removeSnake(snakeId, dropBody = true) {
        const snake = this.snakes.get(snakeId);
        if (snake) {
            if (dropBody && snake.alive) this._dropBody(snake);
            snake.alive = false;
            this.snakes.delete(snakeId);
        }
    }

    _dropBody(snake) {
        const pts = snake.pts;
        const halfLen = pts.length >> 1;
        const dropMass = snake.mass * this.cfg.deathDropShare;
        const dropCount = Math.max(3, Math.min(150, Math.ceil(dropMass / 3), halfLen));
        const valPerDrop = Math.max(1, Math.round((dropMass / dropCount) * 10) / 10);

        for (let i = 0; i < dropCount; i++) {
            const segIdx = 2 * Math.floor((i * halfLen) / dropCount);
            this.spawnFood(
                pts[segIdx] + this.rand(-1.2 * snake.r, 1.2 * snake.r),
                pts[segIdx + 1] + this.rand(-1.2 * snake.r, 1.2 * snake.r),
                valPerDrop,
                snake.guild
            );
        }
    }

    _summary(snake) {
        return {
            id: snake.id,
            name: snake.name,
            guild: snake.guild,
            bot: snake.bot,
            coins: Math.round(snake.coins),
            maxMass: Math.round(snake.maxMass),
            kills: snake.kills,
            alive: Math.round(this.time - snake.born)
        };
    }

    step(dt) {
        const cfg = this.cfg;
        const arenaRadius = this.radius;
        this.time += dt;

        const aliveSnakes = this.alive;
        aliveSnakes.length = 0;
        for (const s of this.snakes.values()) {
            if (s.alive) aliveSnakes.push(s);
        }

        // 1. Movement, Turning & Body segments
        for (const snake of aliveSnakes) {
            const maxTurn = turnSpeed(snake.r) * dt;
            const diff = normalizeAngle(snake.target, snake.angle);
            snake.angle += diff > maxTurn ? maxTurn : diff < -maxTurn ? -maxTurn : diff;

            snake.boosting = snake.boost && snake.mass > cfg.minBoostMass;
            const speed = (snake.boosting ? cfg.boostSpeed : cfg.baseSpeed) * dt;
            const pts = snake.pts;

            pts[0] += Math.cos(snake.angle) * speed;
            pts[1] += Math.sin(snake.angle) * speed;

            const segDist = 0.48 * snake.r;
            const segDistSq = segDist * segDist;

            for (let i = 2; i < pts.length; i += 2) {
                const dx = pts[i - 2] - pts[i];
                const dy = pts[i - 1] - pts[i + 1];
                const d2 = dx * dx + dy * dy;
                if (d2 > segDistSq) {
                    const d = Math.sqrt(d2);
                    const factor = (d - segDist) / d;
                    pts[i] += dx * factor;
                    pts[i + 1] += dy * factor;
                }
            }

            if (snake.boosting) {
                const cost = cfg.boostCost * dt;
                snake.mass -= cost;
                snake.dropAcc += cost;
                if (snake.dropAcc >= 1.6) {
                    snake.dropAcc -= 1.6;
                    this.spawnFood(
                        pts[pts.length - 2] + this.rand(-4, 4),
                        pts[pts.length - 1] + this.rand(-4, 4),
                        1,
                        snake.guild,
                        true
                    );
                }
            }

            const decayFrom = snake.bot ? cfg.botDecayFrom : cfg.decayFrom;
            const decayRate = snake.bot ? cfg.botDecayRate : cfg.decayRate;
            if (snake.mass > decayFrom) {
                snake.mass -= (snake.mass - decayFrom) * decayRate * dt;
            }

            snake.shield = (this.time - snake.born) < cfg.spawnShield;
            snake.r = radiusFor(snake.mass);

            const targetPtsLen = 2 * pointsLengthFor(snake.mass);
            while (pts.length < targetPtsLen) {
                pts.push(pts[pts.length - 2], pts[pts.length - 1]);
            }
            if (pts.length > targetPtsLen) {
                pts.length = targetPtsLen;
            }
        }

        // 2. Populate Spatial Grids
        const segGrid = this.segGrid;
        const foodGrid = this.foodGrid;
        segGrid.clear();
        foodGrid.clear();

        for (const snake of aliveSnakes) {
            const pts = snake.pts;
            for (let i = 0; i < pts.length; i += 2) {
                segGrid.add(pts[i], pts[i + 1], snake, i);
            }
        }

        for (const f of this.food) {
            if (!f.dead) foodGrid.add(f.x, f.y, f, 0);
        }

        // 3. Food Eating
        for (const snake of aliveSnakes) {
            const hx = snake.pts[0];
            const hy = snake.pts[1];
            const eatR = snake.r + 10;

            foodGrid.query(hx, hy, eatR + 15, (f) => {
                if (f.dead) return;
                const dx = f.x - hx;
                const dy = f.y - hy;
                const contactR = eatR + f.r;
                if (dx * dx + dy * dy < contactR * contactR) {
                    f.dead = true;
                    if (f.natural) this.naturalFood--;
                    const multiplier = (f.type !== snake.guild || f.noBonus) ? 1 : cfg.ownCoinMultiplier;
                    const gain = f.v * multiplier;
                    snake.mass += gain;
                    snake.coins += gain;
                    if (snake.mass > snake.maxMass) snake.maxMass = snake.mass;
                }
            });
        }

        // 4. Collisions & Deaths
        const deaths = [];

        for (const snake of aliveSnakes) {
            const hx = snake.pts[0];
            const hy = snake.pts[1];

            // Arena boundary check: instant death
            if (hx * hx + hy * hy > arenaRadius * arenaRadius) {
                deaths.push({ victim: snake, killer: null, segIdx: null });
                continue;
            }

            if (snake.shield) continue;

            const checkR = 0.62 * snake.r;
            let killer = null;
            let killerSegIdx = null;

            segGrid.query(hx, hy, checkR + 40, (otherSnake, segIdx) => {
                if (otherSnake === snake || otherSnake.shield) return;
                if (!cfg.friendlyFire && otherSnake.guild === snake.guild) return;

                const dx = otherSnake.pts[segIdx] - hx;
                const dy = otherSnake.pts[segIdx + 1] - hy;
                const hitDist = checkR + 0.9 * otherSnake.r;

                if (dx * dx + dy * dy >= hitDist * hitDist) return;

                // Head-to-Head rule: if hit near head of other (segIdx <= 2) and other is lighter, victim survives, other will die
                if (segIdx <= 2 && otherSnake.mass < snake.mass) return;

                killer = otherSnake;
                killerSegIdx = segIdx;
                return false; // Stop query on first fatal contact
            });

            if (killer) {
                deaths.push({ victim: snake, killer: killer, segIdx: killerSegIdx });
            }
        }

        // 5. Process Deaths
        for (const death of deaths) {
            const victim = death.victim;
            const killer = death.killer;
            const segIdx = death.segIdx;

            if (!victim.alive) continue;
            victim.alive = false;
            this._dropBody(victim);

            let bounty = 0;
            const killerMassAtImpact = killer ? killer.mass : null;
            if (killer && killer.alive) {
                killer.kills++;
                bounty = Math.round(victim.coins * cfg.killBounty);
                killer.coins += bounty;
                killer.mass += bounty;
                if (killer.mass > killer.maxMass) killer.maxMass = killer.mass;
            }

            this.snakes.delete(victim.id);
            this.events.push({
                type: 'death',
                victim: this._summary(victim),
                x: Math.round(victim.pts[0]),
                y: Math.round(victim.pts[1]),
                r: Math.round(victim.r),
                killer: killer ? {
                    id: killer.id,
                    name: killer.name,
                    guild: killer.guild,
                    bot: killer.bot,
                    mass: killerMassAtImpact,
                    segIdx: segIdx
                } : null,
                cause: killer ? 'snake' : 'border',
                killerSegIdx: segIdx,
                killerMass: killerMassAtImpact,
                bounty: bounty
            });

            if (victim.bot) {
                this.respawns.push(this.time + this.rand(cfg.botRespawn[0], cfg.botRespawn[1]));
            }
        }

        // 6. Bot Respawns
        for (let i = this.respawns.length - 1; i >= 0; i--) {
            if (this.respawns[i] <= this.time) {
                this.respawns.splice(i, 1);
                this.addBot();
            }
        }

        // 7. Food Expirations & Replenishment
        let dropCount = 0;
        for (let i = this.food.length - 1; i >= 0; i--) {
            const f = this.food[i];
            if (f.dead) continue;
            if (f.natural) {
                if (this.time - f.t > f.life) {
                    f.dead = true;
                    this.naturalFood--;
                }
            } else {
                const maxLife = f.noBonus ? cfg.trailLife : cfg.dropLife;
                if (this.time - f.t > maxLife || ++dropCount > cfg.maxDrops) {
                    f.dead = true;
                }
            }
        }

        let writeIdx = 0;
        for (let i = 0; i < this.food.length; i++) {
            if (!this.food[i].dead) {
                this.food[writeIdx++] = this.food[i];
            }
        }
        this.food.length = writeIdx;

        for (let i = 0; i < 30 && this.naturalFood < cfg.foodTarget; i++) {
            this.spawnFood();
        }
    }

    drainEvents() {
        const ev = this.events;
        this.events = [];
        return ev;
    }

    leaderboard(limit = 10) {
        const aliveSnakes = [];
        for (const s of this.snakes.values()) {
            if (s.alive) aliveSnakes.push(s);
        }
        aliveSnakes.sort((a, b) => b.mass - a.mass);
        return aliveSnakes.slice(0, limit).map(s => ({
            id: s.id,
            name: s.name,
            guild: s.guild,
            mass: Math.round(s.mass),
            x: Math.round(s.pts[0]),
            y: Math.round(s.pts[1])
        }));
    }

    rankOf(snakeId) {
        const snake = this.snakes.get(snakeId);
        if (!snake) return null;
        let rank = 1;
        let total = 0;
        for (const s of this.snakes.values()) {
            if (s.alive) {
                total++;
                if (s.mass > snake.mass) rank++;
            }
        }
        return { rank, total };
    }

    guildShare() {
        const share = { eth: 0, near: 0, sol: 0 };
        for (const s of this.snakes.values()) {
            if (s.alive) share[s.guild] += s.mass;
        }
        return share;
    }
}

/**
 * AI Bot Logic (updateBots)
 * Matches exact reverse-engineered behavior from cryptosnake.min.js
 * Uses world.rng() for determinism.
 */
function updateBots(world, dt) {
    const radius = world.radius;
    const cfg = world.cfg;
    const rng = world.rng.bind(world);

    for (const bot of world.snakes.values()) {
        if (!bot.bot || !bot.alive) continue;

        const ai = bot.ai || (bot.ai = {
            think: 0.2 * rng(),
            wander: bot.angle,
            aggro: rng() < 0.35,
            spin: 0,
            lastA: bot.angle,
            cruise: 0
        });

        ai.spin = ai.spin * Math.exp(-dt / 2) + normalizeAngle(bot.angle, ai.lastA);
        ai.lastA = bot.angle;

        // Cruise state: if bot spun violently (|spin| > 1.4 * PI), fly straight for 0.8-1.4s
        if (Math.abs(ai.spin) > 1.4 * Math.PI && ai.cruise <= 0) {
            ai.cruise = 0.8 + 0.6 * rng();
            ai.wander = bot.angle;
            ai.spin = 0;
        }

        if (ai.cruise > 0) ai.cruise -= dt;
        ai.think -= dt;
        if (ai.think > 0) continue;

        ai.think = 0.09 + 0.08 * rng();

        const hx = bot.pts[0];
        const hy = bot.pts[1];
        let targetAngle;
        let wantBoost = false;

        const turnRadius = (cfg.baseSpeed / turnSpeed(bot.r)) * 1.05;
        const cosAngle = Math.cos(bot.angle);
        const sinAngle = Math.sin(bot.angle);

        let bestFood = null;
        let bestFoodScore = 0;
        let bestFoodDist = 0;

        if (ai.cruise <= 0) {
            world.foodGrid.query(hx, hy, 340, (f) => {
                if (f.dead) return;
                const dx = f.x - hx;
                const dy = f.y - hy;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const perpDist = -dx * sinAngle + dy * cosAngle;
                const fwdDist = dx * cosAngle + dy * sinAngle;
                const turnOffset = Math.abs(perpDist) - turnRadius;

                if (fwdDist * fwdDist + turnOffset * turnOffset < turnRadius * turnRadius * 0.92 &&
                    dist > bot.r + f.r + 10) {
                    return;
                }

                const relAngleCos = Math.cos(Math.atan2(dy, dx) - bot.angle);
                const multiplier = (f.type === bot.guild) ? 2 : 1;
                const score = (f.v * multiplier) / (dist + 60) * (1 + 0.5 * relAngleCos);

                if (score > bestFoodScore) {
                    bestFoodScore = score;
                    bestFood = f;
                    bestFoodDist = dist;
                }
            });

            if (bestFood) {
                targetAngle = Math.atan2(bestFood.y - hy, bestFood.x - hx);
                if (bestFood.v >= 3 && bot.mass > 80 && bestFoodDist < 160) {
                    wantBoost = rng() < 0.15;
                }
            } else {
                ai.wander += 0.35 * (rng() - 0.5);
                targetAngle = ai.wander;
            }
        } else {
            targetAngle = ai.wander;
        }

        // Aggro hunting state (hunt snakes with mass < 0.8 * bot.mass)
        if (ai.aggro && bot.mass > 60 && ai.cruise <= 0) {
            let bestTarget = null;
            let minDistSq = 144400; // 380px search radius

            for (const other of world.snakes.values()) {
                if (other === bot || !other.alive || other.mass > 0.8 * bot.mass) continue;
                if (!cfg.friendlyFire && other.guild === bot.guild) continue;

                const dx = other.pts[0] - hx;
                const dy = other.pts[1] - hy;
                const d2 = dx * dx + dy * dy;
                if (d2 < minDistSq) {
                    minDistSq = d2;
                    bestTarget = other;
                }
            }

            if (bestTarget) {
                const leadDist = 60 + 3 * bestTarget.r;
                const tx = bestTarget.pts[0] + Math.cos(bestTarget.angle) * leadDist;
                const ty = bestTarget.pts[1] + Math.sin(bestTarget.angle) * leadDist;
                targetAngle = Math.atan2(ty - hy, tx - hx);
                wantBoost = Math.sqrt(minDistSq) < 200 && bot.mass > cfg.minBoostMass + 40 && rng() < 0.35;
            }
        }

        // Arena boundary evasion
        const distFromCenter = Math.sqrt(hx * hx + hy * hy);
        const edgeThreshold = radius * cfg.botEdge;
        if (distFromCenter > edgeThreshold) {
            const edgeWeight = Math.min(1, (distFromCenter - edgeThreshold) / (0.1 * radius));
            targetAngle += normalizeAngle(Math.atan2(-hy, -hx), targetAngle) * edgeWeight;
        }

        // Raycasting candidate evaluation
        let bestCandidateAngle = targetAngle;
        let lowestCost = Infinity;
        let chosenCandidateDanger = 0;

        const candidateAngles = CANDIDATE_OFFSETS.map(off => bot.angle + off);
        candidateAngles.push(targetAngle);

        for (const candAngle of candidateAngles) {
            const danger = checkBotRay(world, bot, candAngle);
            const cost = 5 * danger + Math.abs(normalizeAngle(candAngle, targetAngle));
            if (cost < lowestCost) {
                lowestCost = cost;
                bestCandidateAngle = candAngle;
                chosenCandidateDanger = danger;
            }
        }

        bot.target = bestCandidateAngle;
        bot.boost = wantBoost && (chosenCandidateDanger === 0);
    }
}

module.exports = {
    World,
    updateBots,
    SpatialGrid,
    DEFAULTS,
    GUILDS,
    GUILD_IDS,
    normalizeAngle,
    radiusFor,
    pointsLengthFor,
    foodRadius,
    turnSpeed,
    mulberry32
};

