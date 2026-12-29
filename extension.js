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
const DEVICE_URL = 'https://auth.x.ai/oauth2/device/code';
const TOKEN_URL = 'https://auth.x.ai/oauth2/token';
const CLIENT_ID = 'b1a00492-073a-47ea-816f-4c329264a828';
const SCOPE = 'openid profile email offline_access grok-cli:access api:access';
const REFRESH_INTERVAL_SEC = 180;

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
        this._infoItem = new PopupMenu.PopupMenuItem('', { reactive: false });
        this._infoItem.label.style_class = 'grok-menu-info';
        this.menu.addMenuItem(this._infoItem);

        this._subItem = new PopupMenu.PopupMenuItem('', { reactive: false });
        this._subItem.label.style_class = 'grok-menu-sub';
        this.menu.addMenuItem(this._subItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        let loginItem = new PopupMenu.PopupMenuItem('Login (one time)');
        loginItem.connect('activate', () => this._startDeviceLogin());
        this.menu.addMenuItem(loginItem);

        let openItem = new PopupMenu.PopupMenuItem('Open Dashboard');
        openItem.connect('activate', () => {
            Gio.AppInfo.launch_default_for_uri('https://grok.com/dashboard', null);
        });
        this.menu.addMenuItem(openItem);

        let refreshItem = new PopupMenu.PopupMenuItem('Refresh now');
        refreshItem.connect('activate', () => this._refresh());
        this.menu.addMenuItem(refreshItem);
    }

    _postForm(url, params, callback) {
        const body = Object.entries(params)
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
            .join('&');

        const message = Soup.Message.new('POST', url);
        message.set_request_body_from_bytes('application/x-www-form-urlencoded', new GLib.Bytes(body));

        this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (session, res) => {
            try {
                const bytes = this._session.send_and_read_finish(res);
                const text = new TextDecoder().decode(bytes.get_data());
                callback(JSON.parse(text));
            } catch (e) {
                callback(null);
            }
        });
    }

    _startDeviceLogin() {
        this._infoItem.label.text = 'Requesting login code…';
        this._subItem.label.text = '';

        this._postForm(DEVICE_URL, {
            client_id: CLIENT_ID,
            scope: SCOPE,
        }, data => {
            if (!data || !data.user_code || !data.device_code) {
                this._infoItem.label.text = 'Failed to start login';
                return;
            }

            const code = data.user_code;
            const uri = data.verification_uri_complete || data.verification_uri;
            const deviceCode = data.device_code;
            const interval = (data.interval || 5) * 1000;

            this._infoItem.label.text = `Login code: ${code}`;
            this._subItem.label.text = 'Browser opened — finish sign-in there';
            Gio.AppInfo.launch_default_for_uri(uri, null);
            Main.notify('Grok Indicator', `Login code: ${code}`);

            this._pollDevice(deviceCode, interval);
        });
    }

    _pollDevice(deviceCode, interval) {
        const poll = () => {
            this._postForm(TOKEN_URL, {
                grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                client_id: CLIENT_ID,
                device_code: deviceCode,
            }, data => {
                if (!data) {
                    this._infoItem.label.text = 'Login failed';
                    return;
                }
                if (data.error === 'authorization_pending') {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval, () => {
                        poll();
                        return GLib.SOURCE_REMOVE;
                    });
                    return;
                }
                if (data.error === 'slow_down') {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval + 5000, () => {
                        poll();
                        return GLib.SOURCE_REMOVE;
                    });
                    return;
                }
                if (data.access_token) {
                    this._saveTokens(data);
                    Main.notify('Grok Indicator', 'Logged in successfully');
                    this._refresh();
                    return;
                }
                this._infoItem.label.text = data.error || 'Login failed';
            });
        };
        poll();
    }

    _saveTokens(data) {
        this._settings.set_string('access-token', data.access_token);
        if (data.refresh_token)
            this._settings.set_string('refresh-token', data.refresh_token);
        if (data.expires_in) {
            const exp = new Date(Date.now() + data.expires_in * 1000).toISOString();
            this._settings.set_string('expires-at', exp);
        }
    }

    _refreshToken(callback) {
        const rt = this._settings.get_string('refresh-token');
        if (!rt) {
            callback(null);
            return;
        }

        this._postForm(TOKEN_URL, {
            grant_type: 'refresh_token',
            client_id: CLIENT_ID,
            refresh_token: rt,
        }, data => {
            if (data && data.access_token) {
                this._saveTokens(data);
                callback(data.access_token);
            } else {
                callback(null);
            }
        });
    }

    _fetchUsage(token) {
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
                    if (percent <= 1) percent = percent * 100;
                    const resetsAt = config.currentPeriod?.end || null;
                    this._updateDisplay(Math.round(percent), resetsAt, null);
                    return;
                }
            } catch (e) {}
            this._updateDisplay(null, null, 'Failed to fetch');
        });
    }

    _refresh() {
        const manual = this._settings.get_string('token').trim();
        if (manual) {
            this._fetchUsage(manual);
            return;
        }

        const access = this._settings.get_string('access-token');
        const expires = this._settings.get_string('expires-at');
        const needsRefresh = !access || (expires && Date.now() > new Date(expires).getTime() - 60000);

        if (needsRefresh) {
            this._refreshToken(newToken => {
                if (newToken) {
                    this._fetchUsage(newToken);
                } else {
                    this._updateDisplay(null, null, 'Not logged in');
                }
            });
        } else {
            this._fetchUsage(access);
        }
    }

    _updateDisplay(percent, resetsAt, error) {
        if (error || percent == null) {
            this._label.text = 'Grok';
            this._label.remove_style_class_name('high');
            this._label.remove_style_class_name('medium');
            this._infoItem.label.text = error || 'No data';
            this._subItem.label.text = '';
            return;
        }

        this._label.text = `${percent}%`;
        this._label.remove_style_class_name('high');
        this._label.remove_style_class_name('medium');
        if (percent >= 90) this._label.add_style_class_name('high');
        else if (percent >= 70) this._label.add_style_class_name('medium');

        this._infoItem.label.text = `Grok   ${percent}% weekly`;
        let sub = '';
        if (resetsAt) {
            try {
                sub = `Resets ${new Date(resetsAt).toLocaleString()}`;
            } catch (_) {
                sub = `Resets ${resetsAt}`;
            }
        }
        this._subItem.label.text = sub;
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
