import test from 'node:test';
import assert from 'node:assert/strict';

import {
    COLS,
    FOOD_PER_LEVEL,
    MIN_SPEED,
    ROWS,
    SPEED_STEP,
    SPEEDS,
    createGame,
    spawnFood,
    step,
    togglePause,
    turn,
} from '../game.js';

/** Deterministic rng so tests never flake. */
const rngSequence = (...values) => {
    let i = 0;
    return () => values[i++ % values.length];
};

/** A game with a hand-built snake and no food in the way. */
const gameWith = (state) => ({
    ...createGame({ rng: () => 0 }),
    food: { x: COLS - 1, y: ROWS - 1 },
    ...state,
});

test('createGame starts with a centred, non-empty snake and valid food', () => {
    const game = createGame({ rng: () => 0 });

    assert.equal(game.snake.length, 3);
    assert.equal(game.status, 'running');
    assert.equal(game.score, 0);
    assert.equal(game.level, 1);
    assert.ok(game.food);
    assert.ok(game.food.x >= 0 && game.food.x < COLS);
    assert.ok(game.food.y >= 0 && game.food.y < ROWS);
    assert.ok(
        !game.snake.some((s) => s.x === game.food.x && s.y === game.food.y),
        'food must never start underneath the snake',
    );
});

test('spawnFood never lands on the snake', () => {
    // A 60-cell body is 15% of the board, so a blind re-roll would collide often.
    const snake = [];
    for (let y = 0; y < 3; y += 1) {
        for (let x = 0; x < 20; x += 1) snake.push({ x, y });
    }

    for (let i = 0; i < 500; i += 1) {
        const food = spawnFood(snake);
        assert.ok(food, 'food should exist while cells remain');
        assert.ok(
            !snake.some((s) => s.x === food.x && s.y === food.y),
            `food spawned on the snake at ${food.x},${food.y}`,
        );
    }
});

test('spawnFood returns the single free cell, and null on a full board', () => {
    const snake = [];
    for (let y = 0; y < ROWS; y += 1) {
        for (let x = 0; x < COLS; x += 1) {
            if (x === 7 && y === 9) continue;
            snake.push({ x, y });
        }
    }

    assert.deepEqual(spawnFood(snake, () => 0.99), { x: 7, y: 9 });
    assert.equal(spawnFood([...snake, { x: 7, y: 9 }]), null);
});

test('spawnFood clamps an rng that returns exactly 1', () => {
    assert.ok(spawnFood([], () => 1));
});

test('turn rejects a 180 degree reversal', () => {
    const game = createGame({ rng: () => 0 });
    assert.equal(game.direction, 'RIGHT');

    const next = turn(game, 'LEFT');
    assert.equal(next.pending.length, 0);
    assert.equal(next.direction, 'RIGHT');
});

test('turn ignores unknown directions and non-running states', () => {
    const game = createGame({ rng: () => 0 });
    assert.equal(turn(game, 'SIDEWAYS').pending.length, 0);
    assert.equal(turn({ ...game, status: 'paused' }, 'UP').pending.length, 0);
    assert.equal(turn({ ...game, status: 'over' }, 'UP').pending.length, 0);
});

test('turn buffers up to two turns and rejects a third', () => {
    const game = createGame({ rng: () => 0 });

    const one = turn(game, 'UP');
    const two = turn(one, 'LEFT');
    const three = turn(two, 'DOWN');

    assert.deepEqual(two.pending, ['UP', 'LEFT']);
    assert.deepEqual(three.pending, ['UP', 'LEFT']);
});

test('regression: down-then-left within one tick is not a fatal reversal', () => {
    // The old code compared keys against the committed direction, so both keys
    // passed and the head drove straight into the neck.
    let game = gameWith({
        snake: [
            { x: 10, y: 10 },
            { x: 9, y: 10 },
            { x: 8, y: 10 },
        ],
    });

    game = turn(game, 'DOWN');
    game = turn(game, 'LEFT');

    game = step(game);
    assert.equal(game.status, 'running');
    assert.deepEqual(game.snake[0], { x: 10, y: 11 });

    game = step(game);
    assert.equal(game.status, 'running');
    assert.deepEqual(game.snake[0], { x: 9, y: 11 });
});

test('turn comparison is against the queued direction, not the committed one', () => {
    const game = createGame({ rng: () => 0 });
    const up = turn(game, 'UP');
    assert.deepEqual(up.pending, ['UP']);

    // DOWN is the opposite of the queued UP, so it must be rejected even though
    // it is not the opposite of the committed RIGHT.
    assert.deepEqual(turn(up, 'DOWN').pending, ['UP']);

    // RIGHT is the opposite of the committed direction, but the head will be
    // travelling UP by then, so it is a legal corner.
    assert.deepEqual(turn(up, 'RIGHT').pending, ['UP', 'RIGHT']);
});

test('step moves the head and drops the tail when not eating', () => {
    const game = gameWith({
        snake: [
            { x: 5, y: 5 },
            { x: 4, y: 5 },
            { x: 3, y: 5 },
        ],
        food: { x: 0, y: 0 },
    });

    const next = step(game);

    assert.deepEqual(next.snake, [
        { x: 6, y: 5 },
        { x: 5, y: 5 },
        { x: 4, y: 5 },
    ]);
    assert.equal(next.snake.length, 3);
    assert.equal(next.score, 0);
});

test('moving into the vacated tail cell is legal', () => {
    // The snake loops back on itself so the head enters the cell the tail is
    // leaving this very tick. Treating that cell as solid would be a false
    // collision and would kill a legal move.
    const game = gameWith({
        snake: [
            { x: 5, y: 5 },
            { x: 4, y: 5 },
            { x: 4, y: 4 },
            { x: 4, y: 3 },
            { x: 5, y: 3 },
            { x: 6, y: 3 },
            { x: 6, y: 4 },
            { x: 6, y: 5 }, // tail, vacated this tick
        ],
        direction: 'RIGHT',
        food: { x: 0, y: 0 },
    });

    const next = step(game);
    assert.equal(next.status, 'running');
    assert.deepEqual(next.snake[0], { x: 6, y: 5 });
    assert.equal(next.snake.length, 8);
});

test('eating grows the snake, scores, and respawns food off the body', () => {
    const game = gameWith({
        snake: [
            { x: 5, y: 5 },
            { x: 4, y: 5 },
        ],
        food: { x: 6, y: 5 },
    });

    const next = step(game);

    assert.equal(next.snake.length, 3);
    assert.equal(next.score, 1);
    assert.equal(next.level, 1);
    assert.ok(next.food);
    assert.ok(
        !next.snake.some((s) => s.x === next.food.x && s.y === next.food.y),
        'new food must not overlap the snake',
    );
});

/**
 * Feed the snake one food at a time by keeping a snack directly ahead of the
 * head, with the body reconstructed each tick so the snake never grows into a
 * wall. Returns the resulting state.
 */
function eatMany(state, count) {
    let game = state;
    for (let eaten = 0; eaten < count; eaten += 1) {
        // Stage a snack directly ahead of the head, then step into it.
        game = { ...game, snake: [{ x: 5, y: 5 }, { x: 4, y: 5 }], food: { x: 6, y: 5 } };
        game = step(game, () => 0.5);
        assert.equal(game.status, 'running', `unexpected status at food ${eaten + 1}`);
    }
    return game;
}

test('level rises every five foods and speed drops by one step', () => {
    const start = gameWith({ snake: [{ x: 5, y: 5 }], food: { x: 6, y: 5 } });
    let game = step(start, () => 0.5);

    assert.equal(game.score, 1);
    assert.equal(game.level, 1, 'the first food must not already be a level up');
    assert.equal(game.speed, SPEEDS.medium);

    game = eatMany(game, FOOD_PER_LEVEL - 1);

    assert.equal(game.score, FOOD_PER_LEVEL);
    assert.equal(game.level, 2);
    assert.equal(game.speed, SPEEDS.medium - SPEED_STEP);
});

test('level always tracks score, even across many levels', () => {
    let game = eatMany(
        gameWith({ snake: [{ x: 5, y: 5 }], food: { x: 6, y: 5 } }),
        60,
    );

    assert.equal(game.score, 60);
    assert.equal(game.level, 1 + Math.floor(60 / FOOD_PER_LEVEL));
});

test('speed never drops below MIN_SPEED', () => {
    let game = eatMany(
        gameWith({ snake: [{ x: 5, y: 5 }], food: { x: 6, y: 5 }, speed: MIN_SPEED }),
        40,
    );

    assert.ok(game.level > 1, 'levels should have advanced');
    assert.equal(game.speed, MIN_SPEED);
});

test('a very low starting speed is still floored on the first level up', () => {
    const game = eatMany(
        gameWith({ snake: [{ x: 5, y: 5 }], food: { x: 6, y: 5 }, speed: 65 }),
        FOOD_PER_LEVEL,
    );

    assert.equal(game.level, 2);
    assert.equal(game.speed, MIN_SPEED);
});

test('hitting a wall ends the game and clears the input queue', () => {
    const game = gameWith({
        snake: [
            { x: COLS - 1, y: 4 },
            { x: COLS - 2, y: 4 },
        ],
        pending: ['UP', 'RIGHT'],
    });

    // The first queued turn (UP) is applied, then the snake keeps the queued
    // direction on the next tick and hits the top wall.
    const turned = step(game);
    assert.equal(turned.status, 'running');

    const next = step(turned);

    assert.equal(next.status, 'over');
    assert.deepEqual(next.pending, []);
    // The fatal position is preserved so the renderer can show it.
    assert.deepEqual(next.snake[0], { x: COLS - 1, y: 3 });
});

test('every wall is fatal', () => {
    const cases = [
        { head: { x: 0, y: 3 }, direction: 'LEFT' },
        { head: { x: 3, y: 0 }, direction: 'UP' },
        { head: { x: COLS - 1, y: 3 }, direction: 'RIGHT' },
        { head: { x: 3, y: ROWS - 1 }, direction: 'DOWN' },
    ];

    for (const { head, direction } of cases) {
        const game = gameWith({
            snake: [head, { x: head.x, y: head.y }],
            direction,
        });
        assert.equal(step(game).status, 'over', `${direction} should be fatal`);
    }
});

test('hitting your own body ends the game', () => {
    const game = gameWith({
        snake: [
            { x: 5, y: 5 },
            { x: 6, y: 5 },
            { x: 6, y: 6 },
            { x: 5, y: 6 },
            { x: 4, y: 6 },
        ],
        direction: 'DOWN',
    });

    assert.equal(step(game).status, 'over');
});

test('filling the board wins instead of spawning food nowhere', () => {
    // Build a full-board serpentine path, then leave the last cell as food.
    const path = [];
    for (let y = 0; y < ROWS; y += 1) {
        const xs = [];
        for (let x = 0; x < COLS; x += 1) xs.push(x);
        if (y % 2 === 1) xs.reverse();
        for (const x of xs) path.push({ x, y });
    }

    const head = path[path.length - 2];
    const free = path[path.length - 1];
    const body = path.slice(0, -2).reverse();
    const direction = free.x > head.x ? 'RIGHT' : free.x < head.x ? 'LEFT' : free.y > head.y ? 'DOWN' : 'UP';

    const game = gameWith({
        snake: [head, ...body],
        direction,
        food: free,
        score: 399,
    });

    const next = step(game);

    assert.equal(next.status, 'won');
    assert.equal(next.food, null);
    assert.equal(next.snake.length, COLS * ROWS);
});

test('step does not mutate the state it is given', () => {
    const game = gameWith({
        snake: [
            { x: 5, y: 5 },
            { x: 4, y: 5 },
        ],
        food: { x: 6, y: 5 },
    });
    const snapshot = structuredClone(game);

    step(game);

    assert.deepEqual(game, snapshot);
});

test('step is a no-op unless the game is running', () => {
    const game = gameWith({ status: 'paused' });
    assert.equal(step(game), game);

    const over = gameWith({ status: 'over' });
    assert.equal(step(over), over);
});

test('togglePause flips running and paused only', () => {
    const game = createGame({ rng: () => 0 });

    const paused = togglePause(game);
    assert.equal(paused.status, 'paused');
    assert.equal(togglePause(paused).status, 'running');

    assert.equal(togglePause({ ...game, status: 'over' }).status, 'over');
    assert.equal(togglePause({ ...game, status: 'won' }).status, 'won');
});

test('a paused game does not advance', () => {
    let game = togglePause(createGame({ rng: () => 0 }));
    const before = structuredClone(game);
    game = step(game);
    assert.deepEqual(game, before);
});
