import { toolboxSettings } from './config.js';
import { eventSource, event_types, main_api, online_status, isGenerating } from '../../../../script.js';
import { power_user } from '../../../power-user.js';
import { oai_settings } from '../../../openai.js';
import { SECRET_KEYS, secret_state } from '../../../secrets.js';

let installed = false;
let attempted = false;

export function init() {
    if (installed) return;
    installed = true;
    eventSource.once(event_types.APP_READY, () => {
        if (!toolboxSettings().proxyAutoConnect || attempted || !power_user.auto_connect || main_api !== 'openai'
            || online_status !== 'no_connection' || isGenerating()
            || oai_settings.chat_completion_source !== 'makersuite'
            || secret_state[SECRET_KEYS.MAKERSUITE]) return;
        // Native auto-connect handles saved Google keys; fill only its proxy-only gap.
        try {
            const url = new URL(oai_settings.reverse_proxy);
            if (!['http:', 'https:'].includes(url.protocol)) return;
        } catch {
            return;
        }
        const button = document.querySelector('#api_button_openai');
        // API drawers are normally collapsed at startup. Their hidden connect
        // button still has ST's click handler and must remain usable here.
        if (!button || button.disabled) return;
        attempted = true;
        // Use ST's existing status check, authentication and proxy confirmation.
        // No text generation request, automatic retry, or credential changes.
        console.info('[google-proxy-autoconnect] Connecting Google reverse proxy once.');
        button.click();
    });
}
