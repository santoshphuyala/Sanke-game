/**
 * Pure Snake game logic.
 *
 * Nothing in this file touches the DOM, timers, or global state, which is what
 * makes it unit-testable (`test/game.test.js`). The renderer lives in main.js.
 *
 * Coordinates are grid cells (0..COLS-1, 0..ROWS-1), not pixels. Multiply by
 * BOX when drawing.
 */

export const COLS = 20;
export const ROWS = 20;
export const BOX = 20; // pixels per cell, used by the renderer
export const BOARD = COLS * BOX;

/** @typedef {{ x: number, y: number }} Cell */
/** @typedef {'LEFT' | 'UP' | 'RIGHT' | 'DOWN'} Direction */
/** @typedef {'running' | 'paused' | 'over' | 'won'} Status */

/**
 * @typedef {object} GameState
 * @property {Cell[]} snake Head first, tail last. Never empty.
 * @property {Direction} direction The direction applied on the last tick.
 * @property {Direction[]} pending Turns queued for upcoming ticks.
 * @property {Cell | null} food Next food cell, or null when the board is full.
 * @property {number} score Number of foods eaten.
 * @property {number} level Derived from score, so the two can never disagree.
 * @property {number} speed Milliseconds per tick. Never below MIN_SPEED.
 * @property {Status} status
 */

export const DIRECTIONS = Object.freeze({
    LEFT: Object.freeze({ x: -1, y: 0 }),
    UP: Object.freeze({ x: 0, y: -1 }),
    RIGHT: Object.freeze({ x: 1, y: 0 }),
    DOWN: Object.freeze({ x: 0, y: 1 }),
});

const OPPOSITE = Object.freeze({
    LEFT: 'RIGHT',
    RIGHT: 'LEFT',
    UP: 'DOWN',
    DOWN: 'UP',
});

/** Starting tick length (ms) for each speed option in the UI. */
export const SPEEDS = Object.freeze({ slow: 200, medium: 150, fast: 100 });

/** Hard floor for speed, so the loop can never be scheduled at 0ms or less. */
export const MIN_SPEED = 60;
/** Milliseconds shaved off the tick length for each new level. */
export const SPEED_STEP = 20;
/** Foods needed to reach the next level. */
export const FOOD_PER_LEVEL = 5;
/** Starting snake length. */
export const START_LENGTH = 3;
/** How many turns may be buffered, which keeps fast double-taps responsive. */
export const MAX_QUEUED_TURNS = 2;

/**
 * Stable numeric key for a cell, used for O(1) occupancy lookups.
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
const cellKey = (x, y) => x + y * COLS;

/**
 * Pick a random cell that no snake segment occupies. Returns null when the
 * board is full, which is how a perfect game ends.
 *
 * Choosing from the free cells (instead of re-rolling the whole board) is what
 * guarantees food never spawns underneath the snake.
 *
 * @param {readonly Cell[]} snake
 * @param {() => number} [rng]
 * @returns {Cell | null}
 */
export function spawnFood(snake, rng = Math.random) {
    const occupied = new Set(snake.map((cell) => cellKey(cell.x, cell.y)));
    const free = [];
    for (let y = 0; y < ROWS; y += 1) {
        for (let x = 0; x < COLS; x += 1) {
            if (!occupied.has(cellKey(x, y))) free.push({ x, y });
        }
    }
    if (free.length === 0) return null;
    // Clamp so an rng() of exactly 1 cannot read past the end of the array.
    const index = Math.min(free.length - 1, Math.floor(rng() * free.length));
    return free[index];
}

/**
 * Build a fresh game in the running state.
 *
 * @param {{ speed?: number, rng?: () => number }} [options]
 * @returns {GameState}
 */
export function createGame({ speed = SPEEDS.medium, rng = Math.random } = {}) {
    const head = { x: Math.floor(COLS / 2), y: Math.floor(ROWS / 2) };
    const snake = [];
    for (let i = 0; i < START_LENGTH; i += 1) {
        snake.push({ x: head.x - i, y: head.y });
    }
    return {
        snake,
        direction: 'RIGHT',
        pending: [],
        food: spawnFood(snake, rng),
        score: 0,
        level: 1,
        speed,
        status: 'running',
    };
}

/**
 * Queue a direction change.
 *
 * The reversal check compares against the *last queued* direction rather than
 * the last committed one. That is what makes a fast "up then left" corner safe:
 * both turns are honoured in order across two ticks instead of folding into a
 * single 180 degree turn that drives the head into the neck.
 *
 * @param {GameState} state
 * @param {Direction} direction
 * @returns {GameState} The same object when the input is rejected.
 */
export function turn(state, direction) {
    if (state.status !== 'running') return state;
    if (!Object.hasOwn(DIRECTIONS, direction)) return state;

    const last =
        state.pending.length > 0
            ? state.pending[state.pending.length - 1]
            : state.direction;

    if (direction === last) return state;
    if (direction === OPPOSITE[last]) return state;
    if (state.pending.length >= MAX_QUEUED_TURNS) return state;

    return { ...state, pending: [...state.pending, direction] };
}

/**
 * Flip between running and paused. Terminal states are left untouched.
 *
 * @param {GameState} state
 * @returns {GameState}
 */
export function togglePause(state) {
    if (state.status === 'running') return { ...state, status: 'paused' };
    if (state.status === 'paused') return { ...state, status: 'running' };
    return state;
}

/**
 * Advance the game by one tick. Returns a new state; the input is never mutated.
 *
 * @param {GameState} state
 * @param {() => number} [rng]
 * @returns {GameState}
 */
export function step(state, rng = Math.random) {
    if (state.status !== 'running') return state;

    const pending = state.pending.slice();
    const direction = pending.length > 0 ? pending.shift() : state.direction;
    const delta = DIRECTIONS[direction];
    const head = {
        x: state.snake[0].x + delta.x,
        y: state.snake[0].y + delta.y,
    };

    const grew =
        state.food !== null && head.x === state.food.x && head.y === state.food.y;

    // The tail cell is vacated this tick unless we grow, so moving into it is
    // legal. Checking the tail as solid would be a false collision.
    const body = grew ? state.snake : state.snake.slice(0, -1);

    const hitWall = head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS;
    const hitSelf = body.some((cell) => cell.x === head.x && cell.y === head.y);

    if (hitWall || hitSelf) {
        return { ...state, direction, pending: [], status: 'over' };
    }

    const snake = [head, ...body];

    if (!grew) {
        return { ...state, snake, direction, pending };
    }

    const score = state.score + 1;
    const level = 1 + Math.floor(score / FOOD_PER_LEVEL);
    const speed =
        level > state.level
            ? Math.max(MIN_SPEED, state.speed - SPEED_STEP)
            : state.speed;
    const food = spawnFood(snake, rng);

    return {
        ...state,
        snake,
        direction,
        pending,
        food,
        score,
        level,
        speed,
        status: food === null ? 'won' : 'running',
    };
}
