const circle = Math.PI * 2;
const point = item => Number.isFinite(item?.x) && Number.isFinite(item?.y);
const round = item => point(item) && Number.isFinite(item.radius) && item.radius > 0;

function disc(g, x, y, radius, fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, radius, 0, circle);
    g.fill();
}

function drawCell(g, cell, settings, spectator) {
    const { x, y, radius: r, hue, name, mass } = cell;
    const fill = g.createRadialGradient(x - r * .32, y - r * .42, 0, x, y, r);
    fill.addColorStop(0, 'hsl(' + hue + ' 94% 81%)');
    fill.addColorStop(.56, 'hsl(' + hue + ' 86% 55%)');
    fill.addColorStop(1, 'hsl(' + hue + ' 77% 36%)');
    disc(g, x, y, r, fill);
    g.lineWidth = 2;
    g.strokeStyle = '#ffffff9c';
    g.stroke();
    disc(g, x - r * .37, y - r * .55, r * .13, '#ffffff6b');
    if (spectator) return;
    const fontSize = Math.max(16, r * .43);
    g.lineWidth = 3.5;
    g.fillStyle = '#fff';
    g.strokeStyle = '#081632cc';
    g.lineJoin = 'round';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    function text(value, top, size) {
        g.font = 'bold ' + size + 'px system-ui, sans-serif';
        g.strokeText(value, x, top, Math.max(94, 2 * r));
        g.fillText(value, x, top, Math.max(94, 2 * r));
    }
    text(name, y - (settings.showMass ? fontSize / 3 : 0), fontSize);
    if (settings.showMass) text(Math.round(mass), y + fontSize * .64, fontSize * .78);
}

function drawVirus(g, item) {
    g.beginPath();
    for (let i = 0; i < 40; i++) {
        const theta = i * circle / 40;
        const r = item.radius * (i % 2 ? .82 : 1);
        g.lineTo(item.x + r * Math.cos(theta), item.y + r * Math.sin(theta));
    }
    g.closePath();
    g.lineWidth = 4;
    g.strokeStyle = '#96ef70';
    g.fillStyle = '#13724ccc';
    g.fill();
    g.stroke();
}

export default class Arena {
    constructor(canvas, settings) {
        this.g = canvas.getContext('2d', { alpha: false });
        this.settings = settings;
        this.resize(false);
    }

    resize(spectator) {
        this.spectator = spectator;
        this.ratio = Math.min(window.devicePixelRatio || 1, 2);
        this.g.canvas.width = Math.round(innerWidth * this.ratio);
        this.g.canvas.height = Math.round(innerHeight * this.ratio);
        const small = Math.min(innerWidth, innerHeight);
        this.scale = spectator ? Math.min((innerWidth - 16) / this.width, (innerHeight - 16) / this.height)
            : Math.max(.68, Math.min(1, small / 500));
        return { screenWidth: Math.ceil(innerWidth / this.scale), screenHeight: Math.ceil(innerHeight / this.scale) };
    }

    // Interpolate between snapshots rather than snapping the camera on each network tick.
    update(frame, id) {
        const me = frame?.pd?.[id];
        if (!point(me) || me.id !== id) return false;
        const list = key => Array.isArray(frame[key]?.[id]) ? frame[key][id] : [];
        this.food = list('vf').filter(round);
        this.mass = list('vm').filter(round);
        this.viruses = list('vv').filter(round);
        const previous = this.positions || new Map();
        this.positions = new Map();
        this.cells = [];
        for (const player of list('vp')) {
            if (!Array.isArray(player?.cells)) continue;
            player.cells.forEach((cell, index) => {
                if (!round(cell)) return;
                const key = player.id + '/' + index;
                const position = previous.get(key) || { x: cell.x, y: cell.y };
                this.positions.set(key, position);
                this.cells.push({
                    ...cell, hue: Number(player.hue) || 0, name: String(player.name || 'Guest').slice(0, 25),
                    position
                });
            });
        }
        this.cells.sort((a,b) => a.mass - b.mass);
        this.me = me;
        this.camera ??= { x: me.x, y: me.y };
        return true;
    }

    draw(time) {
        const g = this.g, dark = this.settings.darkMode;
        g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
        g.fillStyle = dark ? '#080f23' : '#c7d3ee';
        g.fillRect(0, 0, innerWidth, innerHeight);
        if (!this.me) return;
        const blend = 1 - Math.exp(-Math.max(0, time - (this.time || 0)) / 40);
        this.time = time;
        function follow(current, next) {
            current.x += (next.x - current.x) * blend;
            current.y += (next.y - current.y) * blend;
        }
        follow(this.camera, this.me);
        g.translate(innerWidth / 2, innerHeight / 2);
        g.scale(this.scale, this.scale);
        g.translate(-this.camera.x, -this.camera.y);
        g.fillStyle = dark ? '#101d38' : '#f6f9fe';
        g.fillRect(0, 0, this.width, this.height);
        g.lineWidth = 1 / this.scale;
        g.strokeStyle = dark ? '#8fb3ff18' : '#16275317';
        g.beginPath();
        const step = this.spectator ? 250 : 50;
        for (let x = step; x < this.width; x += step) { g.moveTo(x, 0); g.lineTo(x, this.height); }
        for (let y = step; y < this.height; y += step) { g.moveTo(0, y); g.lineTo(this.width, y); }
        g.stroke();
        if (this.settings.visBord) {
            g.strokeStyle = dark ? '#7be7d7' : '#197271';
            g.lineWidth = 3 / this.scale;
            g.strokeRect(0, 0, this.width, this.height);
        }
        for (const food of this.food) {
            const color = 'hsl(' + food.hue + ' 85% ' + (dark ? '69%' : '46%') + ')';
            const r = food.radius * (this.spectator ? 1.3 : .76);
            if (this.settings.roundFood) disc(g, food.x, food.y, r, color);
            else { g.fillStyle = color; g.fillRect(food.x-r, food.y-r, r*2, r*2); }
        }
        for (const item of this.mass) disc(g, item.x, item.y, item.radius, 'hsl(' + item.hue + ' 80% 53%)');
        for (const virus of this.viruses) drawVirus(g, virus);
        for (const cell of this.cells) {
            follow(cell.position, cell);
            drawCell(g, { ...cell, ...cell.position }, this.settings, this.spectator);
        }
    }
}
