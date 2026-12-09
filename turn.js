import { toolboxSettings } from './config.js';
import { getContext } from '../../../extensions.js';
import { extension_prompt_types, extension_prompt_roles } from '../../../../script.js';

const reminder = '【本轮输出】直接从剧情正文开始，接着当前场景，只推进一个情节节拍。过程清单和格式示例仅供构思。正文篇幅与段数遵循玩家本轮明确要求或当前预设的字数规则，写足当前场景再自然停顿。旁白及普通台词用简体中文，保留卡片明确要求的外语台词、专名与格式。正文结束后立即输出卡片要求的状态栏，保留原标签和字段，检查结束标签完整。没有变化的字段沿用上轮。状态栏另计。输出结构以当前角色卡和已激活世界书的明确要求为准，逐字保留正文与状态栏标签的拼写及大小写。只有卡片要求状态栏才输出。';

const replyTypes = new Set(['normal', 'regenerate', 'swipe']);

export function keepProcessPrivate(text) {
    const instruction = /^[ \t]*每条回复必须以思维过程开头[^\r\n]*<cot>[^\r\n]*<\/cot>[^\r\n]*$/m;
    if (!instruction.test(text)) return text;
    return text.replace(instruction, '以下步骤仅供内部构思。回复直接从剧情正文开始，正文后按原格式填写状态栏。')
        .replace(/^[ \t]*<\/?cot>[ \t]*\r?$/gm, '');
}

export function selectedOption(chat) {
    const turns = chat.filter(message => !message.is_system && message.mes?.trim());
    const userIndex = turns.findLastIndex(message => message.is_user);
    const user = turns[userIndex];
    const menu = turns[userIndex - 1];
    if (!user || !menu || menu.is_user) return '';
    const number = user.mes.trim().normalize('NFKC');
    if (!/^[0-9]{1,3}$/.test(number)) return '';

    const options = [...menu.mes.matchAll(/^[ \t]*([0-9０-９]{1,3})[.．、)）][ \t]*([^\r\n]+)/gm)];
    const matches = options.filter(option => option[1].normalize('NFKC') === number);
    return options.length >= 2 && matches.length === 1 ? matches[0][2].trim() : '';
}

export function init() {
    const { eventSource, eventTypes } = getContext();
    let formatReply = false;
    eventSource.on('st-helper-settings-changed', () => { if (!toolboxSettings().turnReminder) { formatReply = false; injectReminder(); } });
    function injectReminder() {
        const context = getContext();
        const option = formatReply ? selectedOption(context.chat ?? []) : '';
        const selection = option
            ? '\n【本轮已选分支】从该选项的起点承接。选项原文：' + option
            : '';
        context.setExtensionPrompt(
            'rp-turn-format',
            formatReply && toolboxSettings().turnReminder ? reminder + selection
                + '\n【回复顺序】先写至少一段读者可见的剧情正文，回应玩家最新一句。使用卡片规定的正文容器。正文写完后再写卡片要求的状态、变量更新或结构化数据，保留其原有标签和语法。状态栏、变量更新、分析和示例都不能代替正文。即使本轮有变量需要更新，也要先完成剧情正文。' : '',
            extension_prompt_types.IN_CHAT,
            0,
            false,
            extension_prompt_roles.USER,
        );
    }

    eventSource.on(eventTypes.GENERATION_AFTER_COMMANDS, (type) => {
        formatReply = toolboxSettings().turnReminder && replyTypes.has(type);
        injectReminder();
    });
    eventSource.on(eventTypes.USER_MESSAGE_RENDERED, () => {
        if (formatReply) injectReminder();
    });
    eventSource.on(eventTypes.CHAT_COMPLETION_PROMPT_READY, ({ chat }) => {
        if (!toolboxSettings().turnReminder || !formatReply || !Array.isArray(chat) || !chat.length) return;
        const turns = (getContext().chat ?? []).filter(message => !message.is_system && message.mes?.trim());
        const userIndex = turns.findLastIndex(message => message.is_user);
        const player = turns[userIndex]?.mes.trim();
        let content = '【本轮主场景】以玩家最新消息结束时的场景状态为起点。第一段写在场角色对玩家的直接反应。已完成的动作视为既成事实，跳过进场、寒暄、邀请及其他已经写过的过程。同一回复里，每个动作或台词只写一次。本轮只推进一个新的互动，玩家未写出的行动、台词和决定留给玩家。平行叙事与变量更新按卡片条件放在正文之后。';
        if (player && !chat.some(message => message.role === 'user'
            && typeof message.content === 'string' && message.content.includes(player))) {
            const prior = turns[userIndex - 1];
            if (prior && !prior.is_user) content += '\n【上一段剧情末尾】\n' + prior.mes.trim().slice(-900);
            content += '\n【玩家最新消息】\n' + player;
        }
        const last = chat.at(-1);
        content += '\n玩家提出明确问题时，由被问到的在场角色在第一段正面回答，然后停在玩家可以接话的位置。';
        if (last.role === 'user' && typeof last.content === 'string') {
            last.content += '\n\n' + content;
        } else {
            chat.push({ role: 'user', content });
        }
    });
    eventSource.on(eventTypes.WORLDINFO_SCAN_DONE, ({ activated }) => {
        if (!toolboxSettings().turnReminder || !formatReply || !activated?.entries) return;
        for (const [key, entry] of activated.entries) {
            const content = keepProcessPrivate(entry.content ?? '');
            if (content !== entry.content) activated.entries.set(key, { ...entry, content });
        }
    });
}
