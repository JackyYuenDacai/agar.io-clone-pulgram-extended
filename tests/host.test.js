import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import config from '../config.js';
import { practicePlayers } from '../host/practice.js';
import server from '../host/server.js';
import util from '../host/lib/util.js';
import players from '../host/map/player.js';

function makeHost(t) {
    const timers = new Map();
    t.mock.method(globalThis, 'setInterval', (fn, delay) => {
        timers.set(fn, delay);
        return fn;
    });
    t.mock.method(globalThis, 'clearInterval', fn => timers.delete(fn));
    t.after(() => server.stopHostLogic());
    const socket = new EventEmitter();
    const map = server.startHostLogic(socket);
    const run = delay => {
        for (const [fn, ms] of timers) if (ms === delay) fn();
    };
    function join(id, type = 'player') {
        socket.emit('connection', { playerId: id, type });
        socket.emit('respawn', { playerId: id });
        socket.emit('gotit', { id, name: id, screenWidth: 600, screenHeight: 500 });
        return map.players.data.find(p => p.id === id);
    }
    return { socket, map, join, timers, run };
}

test('a host has only one set of timers and removes only its own handlers', t => {
    const { socket, map, timers } = makeHost(t);
    assert.equal(server.startHostLogic(socket), map);
    socket.on('connection', () => {});
    assert.equal(timers.size, 3);
    server.stopHostLogic(socket);
    assert.equal(socket.listenerCount('connection'), 1);
    assert.equal(socket.listenerCount('respawn'), 0);
    assert.equal(socket.listenerCount('0'), 0);
    assert.equal(timers.size, 0);
    assert.notEqual(server.startHostLogic(socket), map);
});

test('input validation, resize, feeding and splitting preserve finite cells and split limits', t => {
    const { socket, join, map } = makeHost(t);
    for (const event of ['gotit', 'connection', 'respawn', 'windowResized', '0', '1', '2', 'leave']) {
        socket.emit(event, null);
    }
    const player = join('Sam');
    socket.emit('windowResized', { playerId: 'Sam', target: { screenWidth: 900, screenHeight: 500 } });
    assert.equal(player.screenWidth, 900);
    socket.emit('0', { playerId: 'Sam', target: { x: 3, y: 4 } });
    socket.emit('0', { playerId: 'Sam', target: { x: NaN, y: 5 } });
    assert.deepEqual(player.target, { x: 3, y: 4 });
    player.changeCellMass(0, 330);
    socket.emit('1', { playerId: 'Sam' });
    assert.deepEqual(map.massFood.data[0].direction, { x: .6, y: .8 });
    for (let i = 0; i < 5; i++) socket.emit('2', { playerId: 'Sam' });
    assert.equal(player.cells.length, config.limitSplit);
    assert.equal(player.massTotal, 320);
    socket.emit('leave', { playerId: 'Sam' });
    assert.equal(map.players.data.length, 0);
});

test('a death targets the correct client and the same ID can respawn', t => {
    const { socket, join, map, run } = makeHost(t);
    const large = join('Alice');
    const small = join('Bob');
    map.food.data = [];
    map.viruses.data = [];
    large.changeCellMass(0, 80);
    small.init(large, config.defaultPlayerMass);
    const deaths = [];
    socket.on('RIP', (data, id) => deaths.push([data, id]));
    run(1000 / 120);
    assert.deepEqual(deaths, [[{ playerId: 'Bob' }, 'Bob']]);
    assert.equal(large.massTotal, 100);
    socket.emit('respawn', { playerId: 'Bob' });
    socket.emit('gotit', { id: 'Bob', name: 'Bob' });
    socket.emit('gotit', { id: 'Bob', name: 'Bob' });
    assert.equal(map.players.data.length, 2);
    assert.equal(map.players.data[1].massTotal, config.defaultPlayerMass);
    assert.equal(join('Bob').massTotal, config.defaultPlayerMass);
    assert.equal(map.players.data.length, 2);
});

test('spectators receive the overview, never occupy a cell, and leave cleanly', t => {
    const { socket, join, map, run } = makeHost(t);
    const player = join('Alice');
    join('viewer', 'spectator');
    const frames = [];
    socket.on('serverTellPlayerMove', data => frames.push(data));
    run(1000 / config.networkUpdateFactor);
    const frame = frames.find(data => data.pd.viewer);
    assert.equal(frame.pd.viewer.x, config.gameWidth / 2);
    assert.equal(frame.vp.viewer.length, 1);
    assert.equal(frame.vp.viewer[0].id, 'Alice');
    assert.ok(frame.vf.viewer.length <= 64);
    assert.equal(map.players.data.length, 1);
    socket.emit('leave', { playerId: 'viewer' });
    player.lastHeartbeat -= config.maxHeartbeatInterval + 1;
    run(1000);
    assert.equal(map.players.data.length, 0);
    run(1000 / config.networkUpdateFactor);
    assert.equal(frames.length, 2);
});

test('circle containment requires the full cell, and names support Unicode', () => {
    const a = new players.Cell(0, 0, 40, 0);
    const b = new players.Cell(a.radius, 0, 10, 0);
    assert.equal(players.Cell.checkWhoAteWho(a, b), 0);
    b.x = 0;
    assert.equal(players.Cell.checkWhoAteWho(a, b), 1);
    assert.equal(players.Cell.checkWhoAteWho(b, a), 2);
    for (const name of ['Sam_2', '', '\u5f20 \u4e09']) assert.ok(util.validNick(name));
    for (const name of [null, 'a  b', '<b>', 'a'.repeat(26)]) assert.ok(!util.validNick(name));
});

test('practice fills and repopulates the map without creating extra client views', t => {
    const { socket, join, map, run } = makeHost(t);
    const guest = join('local');
    practicePlayers(map);
    assert.equal(map.players.data.length, 11);
    const bot = map.players.data.find(p => p.id !== guest.id);
    map.players.removePlayerByID(bot.id);
    run(320);
    assert.equal(map.players.data.length, 11);
    assert.ok(map.players.data.some(p => p.id === bot.id && Number.isFinite(p.target.x)));
    const food = map.food.data[0];
    food.x = guest.x;
    food.y = guest.y;
    let frame;
    socket.on('serverTellPlayerMove', data => { frame = data; });
    run(1000 / config.networkUpdateFactor);
    assert.deepEqual(Object.keys(frame.pd), ['local']);
    assert.deepEqual(Object.keys(frame.vf.local[0]).sort(), ['hue', 'radius', 'x', 'y']);
    assert.ok(frame.vp.local.some(p => p.id === 'local'));
});
