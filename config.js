import { extension_settings } from '../../../extensions.js';

export const defaults = Object.freeze({
    formatRepair: true,
    repairCss: true,
    turnReminder: true,
    statusFallback: true,
    proxyAutoConnect: true,
    messageLimit: 5,
});

export function toolboxSettings() {
    const settings = extension_settings['st-helper-toolbox'] ||= {};
    for (const [key, value] of Object.entries(defaults)) {
        if (settings[key] === undefined) settings[key] = value;
    }
    return settings;
}

export function validateConfig(value) {
    if (value?.format !== 'st-helper-toolbox' || value.version !== 1
        || !value.settings || typeof value.settings !== 'object') {
        throw new Error('请选择 ST 辅助工具箱导出的版本 1 配置文件。');
    }
    const result = {};
    for (const [key, fallback] of Object.entries(defaults)) {
        const field = value.settings[key];
        if (field === undefined) { result[key] = fallback; continue; }
        if (key === 'messageLimit') {
            if (!Number.isInteger(field) || field < 0 || field > 1000) {
                throw new Error('消息显示数量必须是 0 至 1000 的整数。');
            }
        } else if (typeof field !== 'boolean') {
            throw new Error(`配置字段 ${key} 必须是开关值。`);
        }
        result[key] = field;
    }
    return result;
}
