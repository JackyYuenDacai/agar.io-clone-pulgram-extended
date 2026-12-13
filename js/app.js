import Controls from './canvas.js';
import Arena from './render.js';
import PulgramSocket, { LocalSocket } from './pulgram-socket.js';
import { loadSettings } from './global.js';
import Host from '../host/server.js';
import { practicePlayers } from '../host/practice.js';
import util from '../host/lib/util.js';
import config from '../config.js';

const $ = id => document.getElementById(id);
const settings = loadSettings();
const controls = new Controls($('cvs'), settings, action);
let session = null, online = false;

function mode(chat) {
    online = chat;
    $('together').setAttribute('aria-pressed', String(chat));
    $('practice').setAttribute('aria-pressed', String(!chat));
    $('modeHint').textContent = chat ? 'Open the game in the same chat to play together' : 'Practice against computer players';
}
function enableChat() {
    if (!window.AndroidBridge || !window.pulgram || session) return;
    try {
        if (pulgram.isStandaloneMode() || !pulgram.getUserId()) return;
        document.querySelector('.modes').hidden = false;
        mode(true);
    } catch { /* Practice is available even if the bridge is still loading. */ }
}
$('practice').onclick = () => mode(false);
$('together').onclick = () => mode(true);
document.addEventListener('pulgramready', enableChat);
enableChat();

for (const button of document.querySelectorAll('.links button')) {
    button.onclick = () => {
        const panel = $(button.getAttribute('aria-controls'));
        const open = panel.hidden;
        for (const link of document.querySelectorAll('.links button')) {
            const active = open && button === link;
            $(link.getAttribute('aria-controls')).hidden = !active;
            link.setAttribute('aria-expanded', String(active));
            link.textContent = active ? 'Back' : link.dataset.label;
        }
        $('playOptions').hidden = open;
    };
    button.dataset.label = button.textContent;
}

function sound(id) {
    if (!settings.sound) return;
    $(id).currentTime = 0;
    $(id).play().catch(() => {});
}

function notice(message, duration = 0) {
    clearTimeout(session?.noticeTimer);
    $('notice').hidden = !message;
    $('notice').textContent = message;
    if (duration) session.noticeTimer = setTimeout(() => { $('notice').hidden = true; }, duration);
}

function finish(message = '') {
    const current = session;
    if (!current) return;
    session = null;
    controls.enabled = false;
    controls.reset();
    clearTimeout(current.noticeTimer);
    clearTimeout(current.joinTimer);
    clearInterval(current.botTimer);
    cancelAnimationFrame(current.frame);
    const { socket } = current;
    Host.stopHostLogic(socket);
    try { socket.emit('leave', { playerId: socket.id }); } catch { /* offline */ }
    try { socket.disconnect(); } catch { /* bridge closed */ }
    $('gameAreaWrapper').hidden = true;
    $('startMenuWrapper').hidden = false;
    $('result').textContent = message;
    $('result').hidden = !message;
}

function action(code) {
    if (!session?.ready || session.spectator) return;
    const split = code === '2';
    const required = split ? config.defaultPlayerMass * 2 : config.defaultPlayerMass + config.fireFood;
    if (session.maxCell < required) return notice('Grow a cell to ' + required + ' mass first', 1300);
    if (split && session.count >= config.limitSplit) return notice('Cell limit reached', 1300);
    session.socket.emit(code, { playerId: session.socket.id });
    if (split) sound('split_cell');
}

function rankings(data) {
    if (!session || !Array.isArray(data?.leaderboard)) return;
    const leaders = data.leaderboard.slice(0, 4).filter(Boolean).map(entry => {
        const row = document.createElement('li');
        row.textContent = String(entry.name || 'Guest').slice(0, 14);
        if (Number.isFinite(entry.mass)) row.textContent += ' · ' + Math.round(entry.mass);
        row.classList.toggle('me', entry.id === session.socket.id);
        return row;
    });
    $('ranking').hidden = !leaders.length;
    $('status').replaceChildren(...leaders);
}

function begin(spectator) {
    if (session) return;
    const name = $('playerNameInput').value.trim().replace(/ +/g, ' ') || 'Guest';
    if (!spectator && !util.validNick(name)) {
        $('nameError').hidden = false;
        $('playerNameInput').focus();
        return;
    }
    $('nameError').hidden = true;
    $('startMenuWrapper').hidden = true;
    $('gameAreaWrapper').hidden = false;
    $('mobile').hidden = $('score').hidden = spectator;
    $('ranking').hidden = true;
    $('mass').textContent = '–';
    $('cvs').focus({ preventScroll: true });
    const socket = online ? new PulgramSocket('AgarOpen') : new LocalSocket('AgarOpen');
    const playerId = socket.id;
    const current = session = { socket, spectator, ready: false, maxCell: 0, count: 0, best: 0 };
    if (!spectator) sound('spawn_cell');
    notice(online ? 'Connecting to chat…' : 'Opening arena…');

    socket.on('host_changed', ({ isMe }) => {
        if (session !== current) return;
        clearInterval(current.botTimer);
        Host.stopHostLogic(socket);
        current.ready = false;
        // A different host starts a new arena, even when we have already joined once.
        clearTimeout(current.joinTimer);
        current.joinTimer = setTimeout(() => finish('Could not join the new arena.'), 12000);
        controls.enabled = false;
        controls.reset();
        current.arena = new Arena($('cvs'), settings);
        if (isMe) {
            const map = Host.startHostLogic(socket);
            if (!online) current.botTimer = practicePlayers(map);
        }
        current.sent = 0;
        current.updated = performance.now();
        socket.emit('connection', { type: spectator ? 'spectator' : 'player', playerName: name, playerId });
        socket.emit('respawn', { playerId });
    });
    socket.on('welcome', data => {
        if (session !== current || data?.to !== playerId || !current.arena || current.ready) return;
        const arena = current.arena;
        arena.width = data.width || config.gameWidth;
        arena.height = data.height || config.gameHeight;
        current.ready = true;
        controls.enabled = !spectator;
        socket.emit('gotit', {
            id: playerId, name: spectator ? 'Guest' : name, ...arena.resize(spectator), target: controls.target
        });
        notice(spectator ? 'Spectating' : matchMedia('(pointer: coarse)').matches ? 'Drag anywhere to steer' : 'Move your mouse or use the arrow keys', 2200);
    });
    socket.on('serverTellPlayerMove', data => {
        if (session !== current || !current.ready || !current.arena.update(data, playerId)) return;
        clearTimeout(current.joinTimer);
        current.updated = performance.now();
        if (spectator) return;
        const me = current.arena.me;
        if (!Array.isArray(me.cells) || !Number.isFinite(me.massTotal)) return;
        current.maxCell = Math.max(0, ...me.cells.map(cell => cell.mass));
        current.count = me.cells.length;
        current.best = Math.max(current.best, Math.round(me.massTotal));
        $('mass').textContent = Math.round(me.massTotal);
        $('split').setAttribute('aria-disabled', String(current.maxCell < 2 * config.defaultPlayerMass || current.count >= config.limitSplit));
        $('feed').setAttribute('aria-disabled', String(current.maxCell < config.defaultPlayerMass + config.fireFood));
    });
    socket.on('leaderboard', rankings);
    socket.on('RIP', data => {
        if ((data?.playerId || data) === playerId) finish('Round over · Peak mass ' + current.best);
    });
    socket.on('kick', data => {
        if (data?.playerId === playerId) finish(data.reason || 'Match ended');
    });
    socket.on('connect_error', () => finish('Could not connect. Try practice or rejoin the chat.'));
    current.joinTimer = setTimeout(() => finish('No arena response. Try again.'), 12000);

    function draw(time) {
        if (session !== current) return;
        current.frame = requestAnimationFrame(draw);
        current.arena?.draw(time);
        if (!current.ready) return;
        if (time - current.updated > 12000) return finish('Match connection lost. Please rejoin.');
        const { x, y } = controls.target;
        const changed = x !== current.x || y !== current.y;
        if (time - current.sent >= (changed ? (online ? 80 : 16) : 1000)) {
            current.sent = time;
            current.x = x;
            current.y = y;
            socket.emit('0', { playerId, target: { x, y } });
        }
    }
    current.frame = requestAnimationFrame(draw);
    try { socket.connect(); } catch { finish('Pulgram is unavailable. Try practice.'); }
}

$('startMenu').onsubmit = event => {
    event.preventDefault();
    if (!$('playOptions').hidden) begin(false);
};
$('playerNameInput').oninput = () => { $('nameError').hidden = true; };
$('spectateButton').onclick = () => begin(true);
$('exit').onclick = () => finish();
window.addEventListener('keydown', e => { if (e.key === 'Escape') finish(); });
window.addEventListener('pagehide', () => finish());
window.addEventListener('resize', () => {
    if (!session?.ready) return;
    controls.reset();
    session.socket.emit('windowResized', {
        playerId: session.socket.id, target: session.arena.resize(session.spectator)
    });
});
