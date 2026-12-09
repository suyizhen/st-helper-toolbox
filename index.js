import { eventSource } from '../../../../script.js';
import { saveSettingsDebounced } from '../../../../script.js';
import { power_user } from '../../../power-user.js';
import { toolboxSettings, validateConfig } from './config.js';
import { init as initFormat } from './format.js?rev=frontend-blocks-1';
import { protectStyleBlocks, protectFrontendBlocks, restoreFrontendBlocks } from './style-protection.mjs?rev=4';
import { init as initTurn } from './turn.js';
import { init as initConnect } from './connect.js';

let installed = false;

function applySettings() {
    const settings = toolboxSettings();
    power_user.chat_truncation = settings.messageLimit;
    $('#chat_truncation, #chat_truncation_counter').val(settings.messageLimit);
    const actions = document.querySelector('#st-helper-repair-actions');
    if (actions) actions.style.display = settings.formatRepair ? 'flex' : 'none';
    saveSettingsDebounced();
    void eventSource.emit('st-helper-settings-changed');
}

export async function init() {
    if (installed) return;
    const container = document.querySelector('#extensions_settings');
    if (!container) {
        console.error('[st-helper-toolbox] Extensions settings container not found.');
        return;
    }
    installed = true;
    const settings = toolboxSettings();
    const section = document.createElement('div');
    section.id = 'st-helper-toolbox';
    section.className = 'extension_container';
    section.innerHTML = `<div class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>ST 辅助工具箱</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content" style="padding:8px">
        <p>格式修复、回复备份、正文提醒与连接辅助。v1.2.2</p>
        <div data-toolbox-controls></div>
        <p style="font-size:0.9em">格式补全会先备份最新回复；手动备份会更新保存点。恢复包含原文和滑动备选。</p>
        <p style="font-size:0.9em">自动连接还需勾选 API 面板的“自动连接到上次的服务器”。仅在刷新后尝试一次，不重试生成请求。</p>
        <label>首次显示消息数量（0 表示全部）<input data-toolbox-limit type="number" min="0" max="1000" step="1" class="text_pole"></label>
        <p style="font-size:0.9em">消息数量在下次打开聊天时生效，不删除历史、不减少模型上下文。修改连接开关后刷新生效。</p>
        <div class="flex-container"><button type="button" class="menu_button" data-toolbox-export>导出配置</button><button type="button" class="menu_button" data-toolbox-import>导入配置</button></div>
        <input type="file" data-toolbox-file accept="application/json,.json" hidden>
        <small>配置导出只包含本工具箱选项，不包含 API 地址、密钥、角色卡和聊天内容。</small>
      </div></div>`;
    container.append(section);
    const controls = section.querySelector('[data-toolbox-controls]');
    const labels = {
        formatRepair: '格式补全与最新回复备份／恢复',
        repairCss: 'CSS 格式保护与括号修复（中间位置需预览确认）',
        turnReminder: '本轮正文与结构提醒',
        statusFallback: '状态栏显示兜底',
        proxyAutoConnect: 'Google 反代自动连接补丁',
    };
    const inputs = {};
    for (const [key, text] of Object.entries(labels)) {
        const label = document.createElement('label');
        label.className = 'checkbox_label';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = settings[key];
        input.addEventListener('change', () => { settings[key] = input.checked; applySettings(); });
        label.append(input, document.createTextNode(text));
        controls.append(label);
        inputs[key] = input;
    }
    const limit = section.querySelector('[data-toolbox-limit]');
    limit.value = settings.messageLimit;
    limit.addEventListener('change', () => {
        const value = Number(limit.value);
        if (limit.value.trim() === '' || !Number.isInteger(value) || value < 0 || value > 1000) {
            limit.value = settings.messageLimit;
            toastr.warning('请输入 0 至 1000 的整数。');
            return;
        }
        settings.messageLimit = value;
        applySettings();
    });
    // Keep the toolbox value in sync if ST's native message display setting is used.
    $('#chat_truncation').on('input.stHelperToolbox', function () {
        settings.messageLimit = Number(this.value);
        limit.value = settings.messageLimit;
        saveSettingsDebounced();
    });
    section.querySelector('[data-toolbox-export]').addEventListener('click', () => {
        const exported = Object.fromEntries([...Object.keys(labels), 'messageLimit'].map(key => [key, settings[key]]));
        const blob = new Blob([JSON.stringify({ format: 'st-helper-toolbox', version: 1, settings: exported }, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'st-helper-toolbox-settings.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    const fileInput = section.querySelector('[data-toolbox-file]');
    section.querySelector('[data-toolbox-import]').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
            if (file.size > 65536) throw new Error('配置文件过大，请选择工具箱导出的配置。');
            const imported = validateConfig(JSON.parse(await file.text()));
            Object.assign(settings, imported);
            for (const key of Object.keys(labels)) inputs[key].checked = settings[key];
            limit.value = settings.messageLimit;
            applySettings();
            toastr.success('配置已导入。请刷新页面，使连接设置完整生效。');
        } catch (error) {
            toastr.error(error.message || '无法读取配置文件。');
        } finally {
            fileInput.value = '';
        }
    });
    initFormat();
    initTurn();
    initConnect();
    applySettings();
    try {
        const { MessageFormatter } = await import('../../../message-formatter.js');
        MessageFormatter.addHook((text, context) => {
            const options = toolboxSettings();
            if (!options.formatRepair || !options.repairCss
                || context.isUser || context.isSystem || context.isReasoning) return text;
            return protectStyleBlocks(protectFrontendBlocks(text));
        }, { stage: MessageFormatter.stage.AFTER_REGEX, order: 999 });
        MessageFormatter.addHook(restoreFrontendBlocks,
            { stage: MessageFormatter.stage.AFTER_MARKDOWN, order: 1 });
    } catch (error) {
        console.warn('[st-helper-toolbox] Early CSS protection API unavailable.', error);
    }
    try {
        const { init: initStatus } = await import('./status.js');
        initStatus();
    } catch (error) {
        console.warn('[st-helper-toolbox] Status fallback API unavailable.', error);
        const notice = document.createElement('p');
        notice.textContent = '当前酒馆缺少状态栏格式化接口，状态栏兜底不可用；其余功能仍可使用。';
        controls.append(notice);
        inputs.statusFallback.disabled = true;
    }
}
