import config from '../config.js';
import util from './lib/util.js';
import { getPosition } from './lib/entityUtils.js';
import mapUtils from './map/map.js';

const INIT_MASS_LOG = util.mathLog(config.defaultPlayerMass, config.slowBase);
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128;
const dimension = (n, limit) => Number.isFinite(n) && n > 0 ? Math.min(n, limit) : limit / 4;
let host;

function resize(player, size) {
    player.screenWidth = dimension(size.screenWidth, config.gameWidth);
    player.screenHeight = dimension(size.screenHeight, config.gameHeight);
}

function startHostLogic(socket) {
    if (host?.socket === socket) return host.map;
    stopHostLogic();

    const map = new mapUtils.Map(config);
    // Keep one real Player per client. Copying instances with object spread
    // discarded their methods on the second respawn.
    const clients = new Map();
    const listeners = new Map();
    function on(event, fn) {
        listeners.set(event, fn);
        socket.on(event, fn);
    }
    function leave(id) {
        map.players.removePlayerByID(id);
        clients.delete(id);
    }
    function active(id) {
        const client = clients.get(id);
        if (client?.joined && !client.spectator) return client.player;
    }

    on('connection', data => {
        if (!validId(data?.playerId) || !['player', 'spectator'].includes(data.type)) return;
        const id = data.playerId;
        leave(id);
        clients.set(id, {
            spectator: data.type === 'spectator', joined: false,
            player: new mapUtils.playerUtils.Player(id)
        });
    });
    on('respawn', data => {
        const client = clients.get(data?.playerId);
        if (!client) return;
        const { player, spectator } = client;
        map.players.removePlayerByID(player.id);
        client.joined = false;
        const position = spectator ? { x: config.gameWidth / 2, y: config.gameHeight / 2 }
            : getPosition(config.newPlayerInitialPosition === 'farthest', util.massToRadius(config.defaultPlayerMass),
                map.players.data.flatMap(p => p.cells));
        player.init(position, config.defaultPlayerMass);
        if (spectator) {
            player.cells = [];
            player.massTotal = 0;
        }
        socket.emit('welcome', {
            to: player.id, width: config.gameWidth, height: config.gameHeight,
            player: { id: player.id, x: player.x, y: player.y, hue: player.hue }
        }, player.id);
    });
    on('gotit', data => {
        const client = clients.get(data?.id);
        if (!client || client.joined || !client.player.cells) return;
        const { player, spectator } = client;
        if (!util.validNick(data.name)) {
            leave(player.id);
            socket.emit('kick', { playerId: player.id, reason: 'Invalid username' }, player.id);
            return;
        }
        player.name = data.name;
        player.setLastHeartbeat();
        resize(player, data);
        client.joined = true;
        if (!spectator) map.players.pushNew(player);
        sendLeaderboard(socket, map);
    });
    on('windowResized', data => {
        const player = active(data?.playerId);
        if (player && data.target) resize(player, data.target);
    });
    on('leave', data => {
        if (clients.has(data?.playerId)) {
            leave(data.playerId);
            sendLeaderboard(socket, map);
        }
    });
    on('pingcheck', () => socket.emit('pongcheck'));
    on('0', data => {
        const client = clients.get(data?.playerId);
        if (!client?.joined) return;
        const { player } = client;
        player.setLastHeartbeat();
        if (client.spectator) return;
        const { x, y } = data.target || {};
        if (Number.isFinite(x) && Number.isFinite(y)) player.target = { x, y };
    });
    on('1', data => {
        const player = active(data?.playerId);
        if (!player) return;
        player.cells.forEach((cell, i) => {
            if (cell.mass >= config.defaultPlayerMass + config.fireFood) {
                player.changeCellMass(i, -config.fireFood);
                map.massFood.addNew(player, i, config.fireFood);
            }
        });
    });
    on('2', data => active(data?.playerId)?.userSplit(config.limitSplit, config.defaultPlayerMass));

    function maintain() {
        const cutoff = Date.now() - config.maxHeartbeatInterval;
        for (const [id, client] of clients) {
            if (client.player.lastHeartbeat >= cutoff) continue;
            leave(id);
            if (client.joined) socket.emit('kick', { playerId: id, reason: 'Connection timed out' }, id);
        }
        map.players.shrinkCells(config.massLossRate, config.defaultPlayerMass, config.minMassLoss);
        map.balanceMass(config.foodMass, config.gameMass, config.maxFood, config.maxVirus);
        if (clients.size) sendLeaderboard(socket, map);
    }

    function tick() {
        for (const player of map.players.data) tickPlayer(map, player);
        map.massFood.move(config.gameWidth, config.gameHeight);
        const deaths = [];
        map.players.handleCollisions((victim, eater) => {
            const cell = map.players.getCell(victim.playerIndex, victim.cellIndex);
            map.players.data[eater.playerIndex].changeCellMass(eater.cellIndex, cell.mass);
            if (map.players.removeCell(victim.playerIndex, victim.cellIndex)) {
                deaths.push(map.players.data[victim.playerIndex].id);
            }
        });
        // The collision traversal still needs the original player indexes.
        for (const id of deaths) {
            map.players.removePlayerByID(id);
            const client = clients.get(id);
            if (!client) continue; // Local computer player
            client.joined = false;
            socket.emit('RIP', { playerId: id }, id);
        }
        if (deaths.length) sendLeaderboard(socket, map);
    }

    maintain();
    host = {
        socket, map, listeners,
        timers: [
            setInterval(maintain, 1000),
            setInterval(tick, 1000 / 120),
            setInterval(() => sendUpdates(socket, map, clients), 1000 / config.networkUpdateFactor)
        ]
    };
    return map;
}

function stopHostLogic(socket) {
    if (!host || (socket && socket !== host.socket)) return;
    for (const timer of host.timers) clearInterval(timer);
    for (const [event, fn] of host.listeners) host.socket.off(event, fn);
    host = null;
}

function tickPlayer(map, player) {
    player.move(config.slowBase, config.gameWidth, config.gameHeight, INIT_MASS_LOG);
    const split = [];
    player.cells.forEach((cell, i) => {
        const food = util.getIndexes(map.food.data, item => cell.contains(item));
        const ejected = util.getIndexes(map.massFood.data, item =>
            !(item.id === player.id && item.speed > 0 && item.num === i) &&
            cell.mass > item.mass * 1.1 && cell.contains(item));
        const viruses = util.getIndexes(map.viruses.data, item => item.mass < cell.mass && cell.contains(item));
        if (viruses.length) {
            split.push(i);
            map.viruses.delete(viruses);
        }
        const gain = ejected.reduce((sum, index) => sum + map.massFood.data[index].mass, food.length * config.foodMass);
        map.food.delete(food);
        map.massFood.remove(ejected);
        if (gain) player.changeCellMass(i, gain);
    });
    player.virusSplit(split, config.limitSplit, config.defaultPlayerMass);
}

function sendLeaderboard(socket, map) {
    socket.emit('leaderboard', { players: map.players.data.length, leaderboard: map.players.getTopPlayers() });
}

// The client paints these entities directly. Keep internal IDs, vectors and
// other simulation data out of the 15 updates sent through chat each second.
const marker = ({ x, y, radius, hue }) => ({
    x: Math.round(x), y: Math.round(y), radius: Math.round(radius), hue
});
const visibleVirus = item => ({
    ...marker(item), stroke: item.stroke, fill: item.fill, strokeWidth: item.strokeWidth
});
const visiblePlayer = ({ id, name, x, y, cells, hue, massTotal }) => ({
    id, name, x, y, hue, massTotal: Math.round(massTotal),
    cells: cells.map(({ x, y, radius, mass }) => ({ x, y, radius, mass }))
});

function sendUpdates(socket, map, clients) {
    const viewers = [], spectators = [];
    for (const { joined, player, spectator } of clients.values()) {
        if (joined) (spectator ? spectators : viewers).push(player);
    }
    if (viewers.length) {
        const update = { pd: {}, vp: {}, vf: {}, vm: {}, vv: {} };
        map.enumerateWhatPlayersSee((player, players, food, mass, viruses) => {
            const id = player.id;
            update.pd[id] = visiblePlayer(player);
            update.vp[id] = players.map(visiblePlayer);
            update.vf[id] = food.map(marker);
            update.vm[id] = mass.map(marker);
            update.vv[id] = viruses.map(visibleVirus);
        }, viewers);
        socket.emit('serverTellPlayerMove', update);
    }
    for (const player of spectators) {
        const { id, x, y } = player;
        // Only small, representative food markers are useful at spectator zoom.
        const stride = id === 'local' ? 1 : Math.max(1, Math.ceil(map.food.data.length / 64));
        const food = map.food.data.filter((_, i) => i % stride === 0);
        socket.emit('serverTellPlayerMove', {
            pd: { [id]: { id, x, y, cells: [], massTotal: 0 } },
            vp: { [id]: map.players.data.map(visiblePlayer) }, vf: { [id]: food.map(marker) },
            vm: { [id]: map.massFood.data.map(marker) }, vv: { [id]: map.viruses.data.map(visibleVirus) }
        }, id);
    }
}

export default { startHostLogic, stopHostLogic };
