import test from 'node:test';
import assert from 'node:assert/strict';
import PulgramSocket, { LocalSocket } from '../js/pulgram-socket.js';

function room(t) {
    t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
    const listeners = [], packets = [];
    function player(id) {
        const bridge = {
            getUserId: () => id,
            setOnMessageReceivedListener: callback => listeners.push(callback),
            sendMessage(content) {
                if (packets.length > 100) throw new Error('message loop');
                packets.push(JSON.parse(content));
                // Include the sender, as a group chat can echo its own events.
                for (const receive of listeners) receive({ senderId: id, type: 'APP_DATA', content });
            }
        };
        const socket = new PulgramSocket('AgarOpen', {}, bridge);
        const changes = [];
        socket.on('host_changed', data => changes.push(data));
        return { socket, changes, bridge };
    }
    return { player, listeners, packets };
}

test('practice needs no bridge and accepts multiple handlers without duplicate connects', () => {
    const socket = new LocalSocket('AgarOpen');
    const events = [];
    const first = n => events.push(n);
    socket.on('host_changed', ({ hostId, isMe }) => events.push(hostId, isMe));
    socket.on('welcome', first);
    socket.on('welcome', n => events.push(2 * n));
    socket.connect();
    socket.connect();
    socket.broadcast('welcome', 1);
    socket.off('welcome', first);
    socket.sendTo('welcome', 3, 'local');
    socket.sendTo('welcome', 9, 'elsewhere');
    socket.disconnect();
    socket.emit('welcome', 10);
    assert.deepEqual(events, ['local', true, 1, 2, 6]);
});

test('room handles join, directed replies, local events and duplicate host announcements once', t => {
    const { player } = room(t);
    const host = player('bob'), client = player('alice');
    const joined = [], welcome = [], scores = [];
    host.socket.on('connection', ({ playerId }) => {
        joined.push(playerId);
        host.socket.sendTo('welcome', { to: playerId }, playerId);
    });
    for (const { socket } of [host, client]) {
        socket.on('welcome', ({ to }) => welcome.push(to));
        socket.on('leaderboard', n => scores.push(n));
    }
    host.socket.connect();
    t.mock.timers.tick(2000);
    client.socket.emit('connection', { playerId: 'alice' });
    client.socket.on('host_changed', () => client.socket.emit('connection', { playerId: 'alice' }));
    client.socket.connect();
    client.socket.connect();
    host.socket.emit('connection', { playerId: 'bob' });
    host.socket.broadcast('leaderboard', 4);
    host.bridge.sendMessage(JSON.stringify({
        type: 'socket', namespace: 'AgarOpen', event: '_host_info', from: 'bob', data: { hostId: 'bob' }
    }));
    assert.deepEqual(joined, ['alice', 'bob']);
    assert.deepEqual(welcome, ['alice', 'bob']);
    assert.deepEqual(scores, [4, 4]);
    assert.equal(client.changes.length, 1);
    assert.equal(host.changes.length, 1);
    assert.equal(client.socket.hostId, 'bob');
});

test('forged sender, controls for another player and client-generated host events are ignored', t => {
    const { player } = room(t);
    const host = player('alice'), client = player('bob');
    const events = [];
    host.socket.on('2', data => events.push(data.playerId));
    host.socket.on('kick', () => events.push('kick'));
    host.socket.connect();
    t.mock.timers.tick(2000);
    client.socket.connect();
    const send = (event, data, from = 'bob') => client.bridge.sendMessage(JSON.stringify({
        type: 'socket', namespace: 'AgarOpen', event, from, data
    }));
    send('2', { playerId: 'eve' }, 'eve');
    send('2', { playerId: 'alice' });
    send('kick', { playerId: 'alice' });
    send('_host_elected', { hostId: 'alice' }, 'eve');
    send('host_changed', { hostId: 'bob' });
    send('2'); // Old keyboard actions omitted the ID.
    assert.deepEqual(events, ['bob']);
    assert.equal(host.socket.isHost, true);
    assert.equal(host.changes.length, 1);
});

test('old hosts detach cleanly and reconnect without duplicate listeners or intervals', t => {
    const { player, packets, listeners } = room(t);
    const a = player('a'), b = player('b');
    a.socket.connect();
    t.mock.timers.tick(2000);
    b.socket.connect();
    a.socket.disconnect();
    assert.equal(b.socket.isHost, true);
    assert.deepEqual(b.changes.map(x => x.hostId), ['a', 'b']);
    a.socket.connect();
    assert.equal(a.socket.hostId, 'b');
    assert.equal(listeners.length, 2);
    b.socket.disconnect();
    a.socket.disconnect();
    const sent = packets.length;
    t.mock.timers.tick(10000);
    assert.equal(packets.length, sent);
});

test('clients that discovered an existing host still recover if it silently vanishes', t => {
    const { player } = room(t);
    const a = player('a'), b = player('b');
    a.socket.connect();
    t.mock.timers.tick(2000);
    b.socket.connect();
    a.bridge.sendMessage = () => {};
    t.mock.timers.tick(8000);
    assert.equal(b.socket.isHost, true);
    assert.equal(b.changes.length, 2);
});
