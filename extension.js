import GObject from 'gi://GObject';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const BILLING_URL = 'https://cli-chat-proxy.grok.com/v1/billing?format=credits';
const REFRESH_INTERVAL_SEC = 180; // 3 minutes
const AUTH_FILE = GLib.get_home_dir() + '/.grok/auth.json';

const GrokIndicator = GObject.registerClass(
class GrokIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Grok Usage', false);
        this._extension = extension;
        this._settings = extension.getSettings();
        this._session = new Soup.Session();

        this._label = new St.Label({
            text: 'Grok',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'grok-indicator-label',
        });
        this.add_child(this._label);

        this._buildMenu();
        this._refresh();
    }

    _buildMenu() {
        // Info section
        this._infoItem = new PopupMenu.PopupMenuItem('Loading…', { reactive: false });
        this.menu.addMenuItem(this._infoItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // Open dashboard
        let openItem = new PopupMenu.PopupMenuItem('Open grok.com/dashboard');
        openItem.connect('activate', () => {
            Gio.AppInfo.launch_default_for_uri('https://grok.com/dashboard', null);
        });
        this.menu.addMenuItem(openItem);

        // Refresh
        let refreshItem = new PopupMenu.PopupMenuItem('Refresh now');
        refreshItem.connect('activate', () => this._refresh());
        this.menu.addMenuItem(refreshItem);

        // Settings
        let settingsItem = new PopupMenu.PopupMenuItem('Set Token / Settings…');
        settingsItem.connect('activate', () => this._openSettings());
        this.menu.addMenuItem(settingsItem);
    }

    _getToken() {
        // 1. Manual token from settings
        const manual = this._settings.get_string('token').trim();
        if (manual) return manual;

        // 2. Auto from ~/.grok/auth.json
        try {
            const file = Gio.File.new_for_path(AUTH_FILE);
            if (file.query_exists(null)) {
                const [ok, contents] = file.load_contents(null);
                if (ok) {
                    const data = JSON.parse(new TextDecoder().decode(contents));
                    // Find first entry with "key"
                    for (const scope of Object.values(data)) {
                        if (scope && scope.key) return scope.key;
                    }
                }
            }
        } catch (e) {
            // ignore
        }
        return null;
    }

    _refresh() {
        const token = this._getToken();
        if (!token) {
            this._updateDisplay(null, null, 'No token. Open menu → Set Token…');
            return;
        }

        const message = Soup.Message.new('GET', BILLING_URL);
        message.request_headers.append('Authorization', `Bearer ${token}`);
        message.request_headers.append('X-XAI-Token-Auth', 'xai-grok-cli');
        message.request_headers.append('x-grok-client-surface', 'gnome-panel');

        this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, res) => {
            try {
                const bytes = this._session.send_and_read_finish(res);
                const text = new TextDecoder().decode(bytes.get_data());
                const data = JSON.parse(text);

                const config = data.config || data;
                let percent = config.creditUsagePercent;
                if (typeof percent === 'number') {
                    if (percent <= 1) percent = percent * 100; // fraction to percent
                    const resetsAt = config.currentPeriod?.end || null;
                    this._updateDisplay(Math.round(percent), resetsAt, null);
                    return;
                }
            } catch (e) {
                // parse / network error
            }
            this._updateDisplay(null, null, 'Failed to fetch (check token)');
        });
    }

    _updateDisplay(percent, resetsAt, error) {
        if (error || percent === null || percent === undefined) {
            this._label.text = 'Grok';
            this._label.remove_style_class_name('high');
            this._label.remove_style_class_name('medium');
            this._infoItem.label.text = error || 'No data';
            return;
        }

        this._label.text = `${percent}%`;
        this._label.remove_style_class_name('high');
        this._label.remove_style_class_name('medium');
        if (percent >= 90) this._label.add_style_class_name('high');
        else if (percent >= 70) this._label.add_style_class_name('medium');

        let info = `Weekly: ${percent}% used`;
        if (resetsAt) {
            try {
                const d = new Date(resetsAt);
                info += ` • Resets ${d.toLocaleString()}`;
            } catch (_) {
                info += ` • Resets ${resetsAt}`;
            }
        }
        this._infoItem.label.text = info;
    }

    _openSettings() {
        const dialog = new St.BoxLayout({
            vertical: true,
            style_class: 'grok-settings-dialog',
        });

        const label = new St.Label({
            text: 'Paste your Grok access token (the "key" from ~/.grok/auth.json).\nAfter one paste it updates automatically every 3 minutes.\nLeave empty to auto-read from ~/.grok/auth.json if it exists.',
        });
        dialog.add_child(label);

        const entry = new St.Entry({
            text: this._settings.get_string('token'),
            hint_text: 'eyJhbGciOi... or leave empty',
            style_class: 'grok-token-entry',
        });
        dialog.add_child(entry);

        const saveBtn = new St.Button({
            label: 'Save & Refresh',
            style_class: 'button',
        });
        saveBtn.connect('clicked', () => {
            this._settings.set_string('token', entry.get_text().trim());
            Main.notify('Grok Indicator', 'Token saved. Refreshing…');
            this._refresh();
            dialog.destroy();
        });
        dialog.add_child(saveBtn);

        // Show as a modal-like popup (simple approach)
        const actor = new St.Widget({ style_class: 'modal-dialog' });
        actor.add_child(dialog);
        Main.uiGroup.add_child(actor);
        actor.set_position(
            (global.stage.width - 500) / 2,
            (global.stage.height - 200) / 2
        );
        // Auto-close on click outside is hard; user can click Save
    }
});

export default class GrokUsageIndicatorExtension extends Extension {
    enable() {
        this._indicator = new GrokIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        this._timeout = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            REFRESH_INTERVAL_SEC,
            () => {
                this._indicator._refresh();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    disable() {
        if (this._timeout) {
            GLib.source_remove(this._timeout);
            this._timeout = null;
        }
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }
}
