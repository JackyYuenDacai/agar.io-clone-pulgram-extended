import mapUtils from './map/map.js';
import util from './lib/util.js';
import config from '../config.js';

const names = ['Nova', 'Pixel', 'Kiwi', 'Orbit', 'Boba', 'Pip', 'Jade', 'Luna', 'Echo', 'Mochi'];
const distance = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

// Practice players use the host's ordinary movement, collisions and mass rules.
// They have no viewport or socket, so the host does not build network snapshots for them.
export function practicePlayers(map) {
    function steer() {
        for (const [index, name] of names.entries()) {
            const id = 'bot-' + index;
            let bot = map.players.data.find(p => p.id === id);
            if (!bot) {
                const radius = util.massToRadius(config.defaultPlayerMass);
                bot = new mapUtils.playerUtils.Player(id);
                bot.init(util.uniformPosition(map.players.data.flatMap(p => p.cells), radius), config.defaultPlayerMass);
                bot.name = name;
                bot.hue = (index * 137) % 360;
                map.players.pushNew(bot);
            }
            bot.setLastHeartbeat();
            const danger = map.players.data.find(p => p !== bot && p.massTotal > bot.massTotal * 1.3 && distance(p, bot) < 180 ** 2);
            if (danger) {
                bot.target = { x: bot.x - danger.x, y: bot.y - danger.y };
                continue;
            }
            let nearest, best = Infinity;
            for (const food of map.food.data) {
                const d = distance(food, bot);
                if (d < best) { best = d; nearest = food; }
            }
            if (nearest) bot.target = { x: nearest.x - bot.x, y: nearest.y - bot.y };
        }
    }
    steer();
    return setInterval(steer, 320);
}
