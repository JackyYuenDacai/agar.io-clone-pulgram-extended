// Settings should also work in WebViews with storage disabled.
export function loadSettings() {
    const settings = {};
    for (const field of document.querySelectorAll('#settings input')) {
        const key = 'open-agar.' + field.id;
        try {
            const saved = localStorage.getItem(key);
            if (saved !== null) field.checked = saved === 'true';
        } catch { /* use the HTML defaults */ }
        settings[field.id] = field.checked;
        field.onchange = () => {
            settings[field.id] = field.checked;
            try { localStorage.setItem(key, String(field.checked)); } catch { /* session only */ }
        };
    }
    return settings;
}
