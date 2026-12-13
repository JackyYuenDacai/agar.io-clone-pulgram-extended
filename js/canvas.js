// Use CSS coordinates for steering, independent of the canvas pixel ratio.
export default class Controls {
    constructor(canvas, settings, action) {
        this.canvas = canvas;
        this.settings = settings;
        this.keys = new Set();
        this.pad = document.getElementById('joystick');
        this.reset();
        canvas.addEventListener('pointerdown', event => {
            if (!this.enabled || this.pointer !== null || event.pointerType === 'mouse') return;
            this.pointer = event.pointerId;
            canvas.setPointerCapture(this.pointer);
            this.anchor = { x: event.clientX, y: event.clientY };
            this.pad.style.left = this.anchor.x + 'px';
            this.pad.style.top = this.anchor.y + 'px';
            this.pad.hidden = false;
            this.moveStick(event);
        });
        canvas.addEventListener('pointermove', event => {
            if (!this.enabled || this.keys.size) return;
            if (event.pointerType === 'mouse') {
                this.target = { x: event.clientX - innerWidth / 2, y: event.clientY - innerHeight / 2 };
            } else if (this.pointer === event.pointerId) this.moveStick(event);
        });
        for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(name, event => {
                if (event.pointerId !== this.pointer) return;
                this.pointer = null;
                this.pad.hidden = true;
                if (!this.keys.size && (!settings.continuity || name === 'pointercancel')) this.stop();
            });
        }
        canvas.addEventListener('pointerleave', event => {
            if (event.pointerType === 'mouse' && !this.keys.size && !settings.continuity) this.stop();
        });
        window.addEventListener('blur', () => this.reset());
        for (const name of ['keydown', 'keyup']) {
            window.addEventListener(name, event => {
                if (!this.enabled || event.altKey || event.metaKey || event.ctrlKey) return;
                if (['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
                    event.preventDefault();
                    if (event.type === 'keydown') this.keys.add(event.code);
                    else this.keys.delete(event.code);
                    this.target = {
                        x: (this.keys.has('ArrowRight') - this.keys.has('ArrowLeft')) * 240,
                        y: (this.keys.has('ArrowDown') - this.keys.has('ArrowUp')) * 240
                    };
                } else if (event.type === 'keydown' && (event.code === 'KeyW' || event.code === 'Space')) {
                    if (event.code === 'Space' && event.target.tagName === 'BUTTON') return;
                    event.preventDefault();
                    if (!event.repeat) action(event.code === 'KeyW' ? '1' : '2');
                }
            });
        }
        for (const [id, code] of [['feed', '1'], ['split', '2']]) {
            document.getElementById(id).onclick = () => {
                if (this.enabled) action(code);
                canvas.focus({ preventScroll: true });
            };
        }
    }

    moveStick(event) {
        const dx = event.clientX - this.anchor.x, dy = event.clientY - this.anchor.y;
        const scale = 30 / Math.max(30, Math.hypot(dx, dy));
        this.pad.firstElementChild.style.transform = 'translate(' + dx * scale + 'px,' + dy * scale + 'px)';
        this.target = { x: dx * scale * 6, y: dy * scale * 6 };
    }

    stop() { this.target = { x: 0, y: 0 }; }

    reset() {
        this.keys.clear();
        this.pointer = null;
        this.pad.hidden = true;
        this.stop();
    }
}
