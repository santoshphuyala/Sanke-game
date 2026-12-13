/**
 * DOM wiring, rendering, and input for the Snake game.
 * All game rules live in game.js; this file only draws and schedules ticks.
 */

import {
    BOARD,
    BOX,
    SPEEDS,
    createGame,
    step,
    togglePause,
    turn,
} from './game.js';

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

const scoreEl = document.getElementById('score');
const levelEl = document.getElementById('level');
const liveScoreEl = document.getElementById('liveScore');
const liveLevelEl = document.getElementById('liveLevel');
const startBtn = document.getElementById('startBtn');
const pauseBtn = document.getElementById('pauseBtn');
const speedSelect = document.getElementById('speedSelect');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlayTitle');
const overlayText = document.getElementById('overlayText');

/** @type {import('./game.js').GameState | null} */
let state = null;
/** @type {number | null} */
let timer = null;
let pixelRatio = 1;

const isTerminal = (game) =>
    game.status === 'over' || game.status === 'won';

/* ------------------------------------------------------------------ canvas */

function resizeCanvas() {
    // Cap the ratio so 3x/4x phones do not allocate an enormous backing store.
    pixelRatio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(BOARD * pixelRatio);
    canvas.height = Math.round(BOARD * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    draw();
}

function roundedRect(x, y, size, radius) {
    if (typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, y, size, size, radius);
        ctx.fill();
        return;
    }
    ctx.fillRect(x, y, size, size);
}

/* ---------------------------------------------------------------- rendering */

function drawBoard() {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, BOARD, BOARD);

    ctx.strokeStyle = '#eef1f4';
    ctx.lineWidth = 1;
    for (let i = 1; i < BOARD / BOX; i += 1) {
        const offset = i * BOX + 0.5;
        ctx.beginPath();
        ctx.moveTo(offset, 0);
        ctx.lineTo(offset, BOARD);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, offset);
        ctx.lineTo(BOARD, offset);
        ctx.stroke();
    }
}

function draw() {
    drawBoard();
    if (!state) return;

    if (state.food) {
        ctx.fillStyle = '#e03131';
        ctx.beginPath();
        ctx.arc(
            state.food.x * BOX + BOX / 2,
            state.food.y * BOX + BOX / 2,
            BOX * 0.32,
            0,
            Math.PI * 2,
        );
        ctx.fill();
    }

    state.snake.forEach((cell, index) => {
        const isHead = index === 0;
        ctx.fillStyle = isHead ? '#2f9e44' : '#69db7c';
        roundedRect(cell.x * BOX + 1, cell.y * BOX + 1, BOX - 2, isHead ? 6 : 4);
    });
}

function render() {
    draw();

    scoreEl.textContent = String(state ? state.score : 0);
    levelEl.textContent = String(state ? state.level : 1);

    // Announce score/level changes to screen readers. Kept separate from the
    // visible stats so the live region only fires on change, not every tick.
    if (liveScoreEl.textContent !== scoreEl.textContent) {
        liveScoreEl.textContent = scoreEl.textContent;
    }
    if (liveLevelEl.textContent !== levelEl.textContent) {
        liveLevelEl.textContent = levelEl.textContent;
    }

    if (!state) {
        overlay.hidden = true;
    } else if (state.status === 'paused') {
        overlayTitle.textContent = 'Paused';
        overlayText.textContent = 'Press Space or Resume to keep playing.';
        overlay.hidden = false;
    } else if (state.status === 'over') {
        overlayTitle.textContent = 'Game over';
        overlayText.textContent = `Score ${state.score} · Level ${state.level}. Press R to try again.`;
        overlay.hidden = false;
    } else if (state.status === 'won') {
        overlayTitle.textContent = 'You win!';
        overlayText.textContent = `You filled the board with ${state.score} snacks.`;
        overlay.hidden = false;
    } else {
        overlay.hidden = true;
    }

    const active = state !== null && !isTerminal(state);
    pauseBtn.disabled = !active;
    pauseBtn.textContent = state && state.status === 'paused' ? 'Resume' : 'Pause';
    speedSelect.disabled = active;
    startBtn.textContent = state === null || isTerminal(state) ? 'Start Game' : 'Restart';
}

/* --------------------------------------------------------- timers and flow */

function stopTimer() {
    if (timer !== null) {
        clearTimeout(timer);
        timer = null;
    }
}

/**
 * Self-scheduling timeout rather than setInterval: each tick re-reads the
 * current speed, so level-ups take effect without tearing down and recreating
 * an interval, and a paused or finished game is never scheduled at all.
 */
function schedule() {
    stopTimer();
    if (state && state.status === 'running') {
        timer = setTimeout(tick, state.speed);
    }
}

function tick() {
    timer = null;
    state = step(state);
    render();
    schedule();
}

function startGame() {
    state = createGame({ speed: SPEEDS[speedSelect.value] ?? SPEEDS.medium });
    render();
    schedule();
}

function togglePauseNow() {
    if (!state || isTerminal(state)) return;
    state = togglePause(state);
    render();
    schedule();
}

/* -------------------------------------------------------------- input */

const KEY_DIRECTIONS = {
    ArrowLeft: 'LEFT',
    ArrowUp: 'UP',
    ArrowRight: 'RIGHT',
    ArrowDown: 'DOWN',
    a: 'LEFT',
    w: 'UP',
    d: 'RIGHT',
    s: 'DOWN',
};

const isTypingTarget = (target) =>
    target instanceof HTMLSelectElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement;

document.addEventListener('keydown', (event) => {
    // Let the speed dropdown keep its own arrow-key behaviour.
    if (isTypingTarget(event.target)) return;

    const direction = KEY_DIRECTIONS[event.key] ?? KEY_DIRECTIONS[event.key.toLowerCase()];

    if (direction) {
        event.preventDefault(); // stop arrow keys from scrolling the page
        if (state && state.status === 'running') state = turn(state, direction);
        return;
    }

    // Ignore key repeat for the discrete actions so holding a key is harmless.
    if (event.repeat) return;

    if (event.key === ' ' || event.code === 'Space') {
        event.preventDefault();
        if (!state || isTerminal(state)) startGame();
        else togglePauseNow();
        return;
    }

    if (event.key.toLowerCase() === 'r') {
        event.preventDefault();
        startGame();
    }
});

startBtn.addEventListener('click', startGame);
pauseBtn.addEventListener('click', togglePauseNow);

// Pause automatically when the tab loses focus, so you do not die while away.
document.addEventListener('visibilitychange', () => {
    if (document.hidden && state && state.status === 'running') togglePauseNow();
});

window.addEventListener('resize', () => {
    const next = Math.min(window.devicePixelRatio || 1, 3);
    if (next !== pixelRatio) resizeCanvas();
    else draw();
});

resizeCanvas();
render();
