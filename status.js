import { toolboxSettings } from './config.js';
import { getContext } from '../../../extensions.js';
import { MessageFormatter } from '../../../message-formatter.js';

export function renderUnformattedStatus(text, context) {
    if (context.isUser || context.isSystem || context.isReasoning) return text;
    return text.replace(/(^|\n)[ \t]*<(status|npc[_-]status|status[_-]block)\s*>((?:(?!<\/?(?:status|npc[_-]status|status[_-]block)\s*>)[\s\S])*)<\/\2\s*>/gi,
        (match, separator, _tag, content) => {
            if (!content.trim()) return match;
            const escaped = content.trim().replaceAll('&', '&amp;')
                .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
            return separator + '\n<details><summary>状态栏 · 原始数据</summary><pre>' +
                escaped + '</pre></details>\n';
        });
}

export function repairStatusTail(text, context) {
    if (context.isUser || context.isSystem || context.isReasoning) return text;
    const tail = /<\/(status|npc[_-]status|status[_-]block)[ \t]*(?=\s*$)/i.exec(text);
    if (!tail) return text;
    const preceding = text.slice(0, tail.index);
    const tags = [...preceding.matchAll(/<(\/?)(status|npc[_-]status|status[_-]block)\s*>/gi)];
    const last = tags.at(-1);
    if (!last || last[1] || last[2].toLowerCase() !== tail[1].toLowerCase()) return text;
    return preceding + '</' + tail[1] + '>' + text.slice(tail.index + tail[0].length);
}

function showPreviousStatus(html, context) {
    if (context.isUser || context.isSystem || context.isReasoning || context.messageId < 1) return html;
    const chat = getContext().chat;
    const current = chat?.[context.messageId];
    if (!current?.mes?.trim() || /<\/?(?:status|npc[_-]status|status[_-]block)\b/i.test(current.mes)) return html;

    for (let index = context.messageId - 1; index >= 0; index--) {
        const message = chat[index];
        if (message.is_user || message.is_system) continue;
        const block = /<(status|npc[_-]status|status[_-]block)\s*>([\s\S]*?)<\/\1\s*>/i.exec(message.mes || '');
        if (!block?.[2].trim()) break;
        const escaped = block[2].trim().replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        return html + '<details><summary>本轮无状态数据 · 查看上一轮</summary><pre>' +
            escaped + '</pre></details>';
    }
    return html;
}

export function hideMalformedCot(text, context) {
    if (context.isUser || context.isSystem || context.isReasoning) return text;
    // Only recognize a leading, explicitly delimited process block.
    const block = /^\s*<cot>[^]*?<\/(cot|cotent)\s*>\s*/i.exec(text);
    if (!block) return text;
    const remainder = text.slice(block[0].length);
    if (!remainder.trim()) return '（本轮只返回了过程清单，缺少剧情正文。）';
    if (block[1].toLowerCase() === 'cotent') return remainder;
    return text;
}

export function init() {
    MessageFormatter.addHook((text, context) => toolboxSettings().statusFallback ? hideMalformedCot(text, context) : text, { stage: MessageFormatter.stage.BEFORE_REGEX });
    MessageFormatter.addHook((text, context) => toolboxSettings().statusFallback ? showPreviousStatus(text, context) : text, { stage: MessageFormatter.stage.AFTER_MARKDOWN });
    MessageFormatter.addHook((text, context) => toolboxSettings().statusFallback ? repairStatusTail(text, context) : text, { stage: MessageFormatter.stage.BEFORE_REGEX });
    MessageFormatter.addHook((text, context) => toolboxSettings().statusFallback ? renderUnformattedStatus(text, context) : text, { stage: MessageFormatter.stage.AFTER_REGEX });
}
