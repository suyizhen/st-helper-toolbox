import { toolboxSettings } from './config.js';
import { getContext, extension_settings } from '../../../extensions.js';
import { css } from '../../../../lib.js';
import { saveSettingsDebounced } from '../../../../script.js';
import { repairTags, recoverToolText } from './repair.mjs?rev=generic-tags-1';
import { installCssRepair } from './css-repair.mjs?rev=style-protection-2';
import { styleProtectionState } from './style-protection.mjs?rev=4';
import { createMessageBackup, getMessageBackup, attachMessageBackup, restoreMessageBackup } from './message-backup.mjs?rev=1';

export function init() {
    const settings = toolboxSettings();
    const cssState = installCssRepair(css, () => settings.formatRepair && settings.repairCss === true, source => {
        // Approvals live in the backed-up message, not the shared plugin export.
        for (const message of getContext().chat ?? []) {
            const entries = message.extra?.stHelperCssRepairs;
            const approved = Array.isArray(entries) ? entries.find(item => item?.source === source) : null;
            if (approved) return approved.repaired;
        }
        return null;
    });
    const anchor = document.querySelector('#nonQRFormItems');
    if (!anchor || document.querySelector('#rp-format-repair-button')) return;

    const row = document.createElement('div');
    row.id = 'st-helper-repair-actions';
    row.style.cssText = 'display:flex;justify-content:center;gap:6px;flex-wrap:wrap;padding:4px';
    const button = document.createElement('button');
    button.id = 'rp-format-repair-button';
    button.type = 'button';
    button.className = 'menu_button';
    button.textContent = '格式补全';
    button.title = '补缺失标签；安全修复 CSS 末尾括号，预览中间缺失括号的候选；保留正文';
    const backupButton = document.createElement('button');
    backupButton.id = 'rp-message-backup-button';
    backupButton.type = 'button';
    backupButton.className = 'menu_button';
    backupButton.textContent = '备份本条';
    backupButton.title = '保存当前最新 AI 回复及全部滑动备选；再次点击更新这条回复的备份';
    const restoreButton = document.createElement('button');
    restoreButton.id = 'rp-message-restore-button';
    restoreButton.type = 'button';
    restoreButton.className = 'menu_button';
    restoreButton.textContent = '恢复本条';
    restoreButton.title = '从该回复保存的备份恢复原文、滑动备选和修复开关';
    row.append(button, backupButton, restoreButton);
    anchor.before(row);

    let busy = false;
    const setBusy = value => {
        busy = value;
        for (const control of [button, backupButton, restoreButton]) control.disabled = value;
    };
    function latestTarget() {
        if (busy) return null;
        if (!settings.formatRepair) { toastr.info('请先在 ST 辅助工具箱中开启格式修复与备份。'); return null; }
        const context = getContext();
        const id = context.chat?.length - 1;
        const message = context.chat?.[id];
        if (!message?.mes || message.is_user || message.is_system) {
            toastr.info('当前最后一条消息不是可处理的 AI 回复。');
            return null;
        }
        if (document.querySelector('#mes_stop')?.getClientRects().length) {
            toastr.info('请等当前回复生成完毕。');
            return null;
        }
        return { context, id, message };
    }
    async function saveBackup(context, message, overwrite = false) {
        if (!overwrite && getMessageBackup(message)) return;
        const previousExtra = structuredClone(message.extra);
        attachMessageBackup(message, createMessageBackup(message, settings.repairCss === true));
        try { await context.saveChat(); }
        catch (error) { message.extra = previousExtra; throw error; }
    }
    backupButton.addEventListener('click', async () => {
        const target = latestTarget();
        if (!target) return;
        setBusy(true);
        try {
            await saveBackup(target.context, target.message, true);
            toastr.success('已备份本条回复，刷新后仍可恢复。再次备份会更新保存点。');
        } catch { toastr.error('备份保存失败，原回复未改动。'); }
        finally { setBusy(false); }
    });
    restoreButton.addEventListener('click', async () => {
        const target = latestTarget();
        if (!target) return;
        const { context, id, message } = target;
        const backup = getMessageBackup(message);
        if (!backup) { toastr.info('这条回复尚无备份；已有损坏内容无法凭空恢复。'); return; }
        const old = structuredClone(message);
        const oldCssSetting = settings.repairCss;
        setBusy(true);
        try {
            restoreMessageBackup(message, backup);
            await context.saveChat();
            settings.repairCss = backup.cssRepairEnabled;
            saveSettingsDebounced();
            context.updateMessageBlock(id, message);
            toastr.success('已恢复本条回复及其滑动备选，备份仍保留。');
        } catch {
            for (const name of Object.keys(message)) delete message[name];
            Object.assign(message, old);
            settings.repairCss = oldCssSetting;
            toastr.error('恢复保存失败，已保留当前版本。');
        } finally { setBusy(false); }
    });

    button.addEventListener('click', async () => {
        const target = latestTarget();
        if (!target) return;
        const { context, id, message } = target;
        setBusy(true);
        try { await saveBackup(context, message); }
        catch { toastr.error('自动备份失败，已停止格式补全。'); setBusy(false); return; }
        setBusy(false);
        if (getContext().chat !== context.chat || context.chat[id] !== message) return;
        const fixedBefore = cssState.repaired;
        const failedBefore = cssState.failed;
        const protectedBefore = styleProtectionState.protected;
        const fencesBefore = styleProtectionState.fences;
        // Re-run the existing formatter so CSS inserted by character/preset regexes is checked too.
        cssState.pending.clear();
        cssState.capture = settings.repairCss === true;
        try { context.updateMessageBlock(id, message); }
        finally { cssState.capture = false; }
        if (cssState.pending.size) {
            const pending = [...cssState.pending];
            const preview = pending.flatMap(([source, candidate], index) => candidate.insertions.map(item => {
                const before = source.slice(Math.max(0, item.at - 55), item.at);
                const after = source.slice(item.at, item.at + 70);
                const line = source.slice(0, item.at).split('\n').length;
                return `样式 ${index + 1}，第 ${line} 行附近（${item.reason}）：\n${before}【插入 ${item.text.trim()}】${after}`;
            })).join('\n\n');
            if (!window.confirm('找到仅插入括号的 CSS 修复候选，已通过解析检查。\n这不保证符合原作者意图；原本有意使用 CSS 嵌套时请取消。\n\n'
                + preview.slice(0, 3000) + '\n\n是否应用？已保留修改前回复备份。')) return;
            if (getContext().chat !== context.chat || context.chat[id] !== message) return;
            const previousExtra = structuredClone(message.extra);
            setBusy(true);
            try {
                const existing = message.extra?.stHelperCssRepairs ?? [];
                const combined = [...existing.filter(item => !cssState.pending.has(item.source)),
                    ...pending.map(([source, candidate]) => ({ source, repaired: candidate.repaired }))];
                if (combined.length > 12) throw new Error('本条样式修复记录超过上限。');
                message.extra ??= {};
                message.extra.stHelperCssRepairs = combined;
                await context.saveChat();
                context.updateMessageBlock(id, message);
                toastr.success('已应用 CSS 括号修复，并随本条回复保存。可用“恢复本条”撤回。正文与原样式源未改写。');
            } catch (error) {
                message.extra = previousExtra;
                context.updateMessageBlock(id, message);
                toastr.error(error.message || 'CSS 修复保存失败，已保留原版本。');
            } finally {
                cssState.pending.clear();
                setBusy(false);
            }
            return;
        }
        if (cssState.repaired > fixedBefore) {
            toastr.success('已应用可验证的 CSS 括号修复并重新显示。正文未改写。');
            return;
        }
        if (cssState.failed > failedBefore) {
            toastr.warning('检测到 CSS 错误，但未找到能通过解析验证的括号修复候选；没有改写原样式。');
            return;
        }
        if (styleProtectionState.protected > protectedBefore) {
            toastr.success('已保护 CSS 样式块，避免 Markdown 混入换行或代码块标签；正文未改写。');
            return;
        }
        if (styleProtectionState.fences > fencesBefore) {
            toastr.success('已保护完整 HTML 前端，避免 Markdown 改写内部脚本和样式；正文未改写。');
            return;
        }
        const recovered = recoverToolText(message.mes);
        const result = recovered === null ? repairTags(message.mes) : { repaired: recovered, insertions: [] };
        if (result.error) {
            toastr.warning(result.error);
            return;
        }
        if (recovered === null && !result.insertions.length) {
            toastr.info('未找到可确定位置的缺失标签。');
            return;
        }
        const labels = result.insertions.map(({ name }) => `</${name}>`).join('、');
        const question = recovered === null ? `为最新一条 AI 回复补上 ${labels}？`
            : '检测到可提取的剧情和格式块。将从工具调用外壳中恢复原内容，并保留原版为备选。继续？';
        if (!window.confirm(question)) return;

        const old = message.mes;
        const swipe = Array.isArray(message.swipes) ? message.swipe_id : undefined;
        const oldSwipes = message.swipes;
        const oldInfo = message.swipe_info;
        const oldSwipe = message.swipes?.[swipe];
        setBusy(true);
        try {
            message.mes = result.repaired;
            if (recovered !== null) {
                const swipes = Array.isArray(oldSwipes) && oldSwipes.length ? [...oldSwipes] : [old];
                const info = swipes.map((_, index) => oldInfo?.[index] ?? { send_date: message.send_date, extra: structuredClone(message.extra ?? {}) });
                swipes.push(recovered);
                info.push({ send_date: message.send_date, extra: structuredClone(message.extra ?? {}) });
                message.swipes = swipes;
                message.swipe_info = info;
                message.swipe_id = swipes.length - 1;
            } else if (Number.isInteger(swipe) && swipe >= 0 && swipe < message.swipes.length) {
                message.swipes[swipe] = result.repaired;
            }
            await context.saveChat();
            context.updateMessageBlock(id, message);
            toastr.success(recovered === null ? `已补 ${result.insertions.length} 个标签。` : '已恢复原剧情，异常版本保留为备选。');
        } catch {
            message.mes = old;
            message.swipes = oldSwipes;
            message.swipe_info = oldInfo;
            message.swipe_id = swipe;
            if (Number.isInteger(swipe) && oldSwipes) oldSwipes[swipe] = oldSwipe;
            toastr.error('格式补全保存失败。');
        } finally {
            setBusy(false);
        }
    });
}
