// Open Agar uses the same event handlers for practice and Pulgram matches.
// Practice only loops events back to this tab, with no SDK or network traffic.
export class LocalSocket {
    constructor(namespace = 'default', initialHandlers = {}) {
        this.namespace = namespace;
        this.id = 'local';
        this.hostId = null;
        this.participants = new Map();
        this.listeners = new Map();
        for (const [name, callback] of Object.entries(initialHandlers)) this.on(name, callback);
    }

    get isHost() { return this.hostId !== null && this.id === this.hostId; }

    on(name, callback) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name).add(callback);
    }

    off(name, callback) {
        if (callback) this.listeners.get(name)?.delete(callback);
        else this.listeners.delete(name);
    }

    _dispatch(name, data) {
        for (const callback of [...(this.listeners.get(name) || [])]) callback(data);
    }

    _setHost(id) {
        if (id === this.hostId) return;
        const previousHostId = this.hostId;
        this.hostId = id;
        this._dispatch('host_changed', { hostId: id, isMe: this.isHost, previousHostId });
        if (!previousHostId) this._dispatch('connected', { hostId: id, isHost: this.isHost });
    }

    connect() {
        this.participants.set(this.id, Date.now());
        this._setHost(this.id);
    }

    emit(name, data, targetId = null) {
        if (this.isHost && (!targetId || targetId === this.id)) this._dispatch(name, data);
    }

    broadcast(name, data) {
        if (this.isHost) this.emit(name, data);
    }

    sendTo(name, data, targetId) {
        if (this.isHost) this.emit(name, data, targetId);
    }

    status() {
        return {
            isHost: this.isHost, hostId: this.hostId, participants: [...this.participants.keys()],
            connected: this.hostId !== null, namespace: this.namespace
        };
    }

    disconnect() {
        this.hostId = null;
        this.participants.clear();
    }
}

// The original SDK has no unsubscribe method. Keep one bridge callback and
// remove individual game listeners when returning to the menu.
const subscribers = new WeakMap();
function subscribe(bridge, callback) {
    if (!subscribers.has(bridge)) {
        const clients = new Set();
        bridge.setOnMessageReceivedListener(message => {
            for (const receive of clients) receive(message);
        });
        subscribers.set(bridge, clients);
    }
    const clients = subscribers.get(bridge);
    clients.add(callback);
    return () => clients.delete(callback);
}

const inputs = new Set(['connection', 'respawn', 'gotit', 'windowResized', '0', '1', '2', 'leave', 'pingcheck']);
const updates = new Set(['welcome', 'serverTellPlayerMove', 'leaderboard', 'RIP', 'kick',
    'playerJoin', 'playerDisconnect', 'playerDied', 'pongcheck']);
const heartbeatMs = 2000;
const timeoutMs = 6500;

export default class PulgramSocket extends LocalSocket {
    constructor(namespace, initialHandlers, bridge = window.pulgram) {
        super(namespace, initialHandlers);
        this.bridge = bridge;
        this.id = bridge.getUserId();
        this.unsubscribe = null;
    }

    connect() {
        if (this.unsubscribe) return;
        if (!this.id) return this._dispatch('connect_error', 'Missing Pulgram user ID');
        this.participants.set(this.id, Date.now());
        this.unsubscribe = subscribe(this.bridge, message => this._receive(message));
        // Keep checking even when an existing host answers during discovery.
        this.timer = setInterval(() => this._checkHost(), heartbeatMs);
        this._send('_join', { userId: this.id });
        this._send('_request_host', { userId: this.id });
    }

    disconnect() {
        if (!this.unsubscribe) return;
        clearInterval(this.timer);
        this.unsubscribe();
        this.unsubscribe = null;
        super.disconnect();
        this._send('_leave', { userId: this.id });
    }

    _send(event, data, to = null) {
        const packet = {
            type: 'socket', namespace: this.namespace, event, data,
            from: this.id, to, timestamp: Date.now()
        };
        this.bridge.sendMessage(JSON.stringify(packet));
    }

    emit(name, data, targetId = null) {
        // Game setup runs on host_changed. Never replay controls from a previous round.
        if (!this.hostId) return;
        if (!this.isHost) {
            if (inputs.has(name)) this._send(name, data, this.hostId);
            return;
        }
        if (updates.has(name) && targetId !== this.id && this.participants.size > 1) {
            this._send(name, data, targetId);
        }
        super.emit(name, data, targetId);
    }

    _announce(event, targetId = null) {
        this._send(event, { hostId: this.id, participants: [...this.participants.keys()] }, targetId);
    }

    _checkHost() {
        const now = Date.now();
        for (const [id, seen] of this.participants) {
            if (id !== this.id && now - seen > timeoutMs) this._remove(id);
        }
        if (!this.participants.has(this.hostId)) {
            this._elect();
            if (!this.isHost) this._send('_request_host', { userId: this.id });
        }
        this._send('_ping', { userId: this.id });
    }

    _elect() {
        // Wait for another candidate's announcement before directing any input
        // to them. The host installs its game handlers before inviting peers.
        if ([...this.participants.keys()].sort()[0] === this.id && !this.isHost) {
            this._setHost(this.id);
            this._announce('_host_elected');
        }
    }

    _remove(id) {
        if (!this.participants.delete(id)) return;
        this._dispatch('user_left', { userId: id });
        if (this.isHost) this._dispatch('leave', { playerId: id });
        if (this.hostId === id) this._elect();
    }

    _receive(message) {
        const sender = message?.senderId;
        if (typeof sender !== 'string' || !sender || sender === this.id ||
            (message.type && message.type !== 'APP_DATA')) return;
        let packet;
        try { packet = JSON.parse(message.content); } catch { return; }
        if (packet?.type !== 'socket' || packet.namespace !== this.namespace || packet.from !== sender) return;
        const { event, data, to } = packet;
        if (event === '_leave') return this._remove(sender);
        this.participants.set(sender, Date.now());
        if (to && to !== this.id) return;
        if (event === '_join') return this._dispatch('user_joined', { userId: sender });
        if (event === '_request_host' && this.isHost) return this._announce('_host_info', sender);
        if (event === '_host_elected' || event === '_host_info') {
            if (data?.hostId !== sender) return;
            // Keep an established room. If two hosts started at once, the
            // original protocol's lowest-ID tie-break resolves the race.
            if (this.participants.has(this.hostId) && sender !== this.hostId &&
                (event !== '_host_elected' || sender > this.hostId)) return;
            return this._setHost(sender);
        }
        if (!this.isHost) {
            if (sender === this.hostId && updates.has(event)) this._dispatch(event, data);
            return;
        }
        if (!inputs.has(event)) return;
        // Trust the chat envelope, never a different ID in a game packet.
        const field = event === 'gotit' ? 'id' : 'playerId';
        if (data?.[field] && data[field] !== sender) return;
        this._dispatch(event, { ...data, [field]: sender });
    }
}

if (typeof window !== 'undefined') window.PulgramSocket = PulgramSocket;
