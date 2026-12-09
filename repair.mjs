export function repairTags(text) {
    // Complete the existing reply envelope when its only root closer is unmatched.
    const contentTokens = [...text.matchAll(tagTokens)].filter(match => match[8] && match[10].toLowerCase() === 'content');
    const rootOpeningMissing = !contentTokens.some(match => !match[9])
        && contentTokens.filter(match => match[9]).length === 1;
    if (rootOpeningMissing) {
        const result = repairTags('<content>' + text);
        if (result.error) return result;
        return {
            repaired: result.repaired,
            insertions: [{ at: 0, name: 'content', opening: true }, ...result.insertions],
        };
    }
    const insertions = [];
    let open = false;
    for (const match of text.matchAll(/\[(\/?)(img_Declare|image)\]/gi)) {
        const closing = !!match[1];
        const name = match[2].toLowerCase();
        if (open && (name === 'image' && !closing || name === 'img_declare' && !closing)) {
            insertions.push({ at: match.index, name: 'img_Declare' });
            open = false;
        }
        if (name === 'img_declare') {
            if (closing && !open) return { error: '发现孤立的 [/img_Declare]，无法确定开始位置。' };
            open = !closing;
        }
    }
    if (open) insertions.push({ at: text.trimEnd().length, name: 'img_Declare' });
    let repaired = text;
    for (const item of insertions.slice().reverse()) {
        repaired = repaired.slice(0, item.at) + '[/img_Declare]' + repaired.slice(item.at);
    }
    const result = repairAngleTags(repaired);
    if (result.error) return result;
    return { repaired: result.repaired, insertions: [...insertions, ...result.insertions] };
}
// HTML void elements have no end tag. All other complete tag tokens,
// including custom card tags, participate in nesting checks.
const voidElements = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const topLevel = new Set([
    'content', 'logic_check', 'battle_judge', 'game', 'background',
    'options', 'comment', 'completion_check', '摘要', 'npc_status',
]);

const tagTokens = /(^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[^\n]*$|$(?![\s\S])))|(^[ \t]*~~~[^\n]*\n[\s\S]*?(?:^[ \t]*~~~[^\n]*$|$(?![\s\S])))|(`+[^`\n]*`+)|(<!--[\s\S]*?(?:-->|$(?![\s\S])))|(<UpdateVariable>[\s\S]*?<\/UpdateVariable>)|(<(script|style|textarea|title)\b(?:"[^"]*"|'[^']*'|[^'">])*\s*>[\s\S]*?<\/\7\s*>)|(<(\/?)([\p{L}_][\p{L}\d_:.-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^'">])*)?\s*\/?>)/gimu;

function repairAngleTags(text) {
    if (/<\/?(?:tool_call|UpdateVariable|JSONPatch|Analysis)\b/i.test(text)) {
        // Keep tool payloads opaque. Normal variable blocks can coexist with prose.
        if (/<\/?tool_call\b/i.test(text)
            || /<UpdateVariable\b/i.test(text.replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/g, ''))) {
            return { error: '检测到工具调用或不完整的变量块，无法仅靠补标签安全修复。' };
        }
    }

    const stack = [];
    const insertions = [];
    // Quoted attribute values may contain '>'. Fences, comments and raw-text
    // elements must remain opaque so literal examples do not become repairs.
    for (const match of text.matchAll(tagTokens)) {
        const [, fence, tildeFence, inline, comment, variables, raw, , tag, close, name] = match;
        if (fence || tildeFence || inline || raw) continue;
        if (comment) {
            if (!comment.endsWith('-->')) return { error: 'HTML 注释尚未结束，无法安全判断其后的标签。' };
            continue;
        }
        if (variables && stack.length === 1 && topLevel.has(stack[0].key)
            && !hasClosingTag(text, stack[0].key, match.index + match[0].length)) {
            insertions.push({ at: match.index, name: stack.pop().name });
            continue;
        }
        if (!tag) continue;
        const key = name.toLowerCase();
        if (voidElements.has(key) || /\/\s*>$/.test(tag)) continue;
        if (!close && ['script', 'style', 'textarea', 'title'].includes(key)) {
            return { error: `发现未闭合的 <${name}>，其内容边界不明确，未自动补全。` };
        }

        if (!close) {
            if (stack.length === 1 && topLevel.has(stack[0].key) && topLevel.has(key)
                && !hasClosingTag(text, stack[0].key, match.index + match[0].length)) {
                insertions.push({ at: match.index, name: stack.pop().name });
            }
            stack.push({ key, name });
            continue;
        }

        const parent = stack.findLastIndex(entry => entry.key === key);
        if (parent < 0) return { error: `发现 </${name}>，无法确定缺失开始标签的位置。` };
        while (stack.length - 1 > parent) {
            insertions.push({ at: match.index, name: stack.pop().name });
        }
        stack.pop();
    }

    while (stack.length) insertions.push({ at: text.trimEnd().length, name: stack.pop().name });
    let repaired = text;
    for (const { at, name } of insertions.slice().reverse()) {
        repaired = repaired.slice(0, at) + `</${name}>` + repaired.slice(at);
    }
    return { repaired, insertions };
}

function hasClosingTag(text, name, from) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`</${escaped}\\s*>`, 'i').test(text.slice(from));
}

export function recoverToolText(text) {
    const wrapper = /^\s*<tool_call>\s*([\s\S]*?)\s*<\/tool_call>(?:\s*Functions:\s*\r?\n- soliumbra_reply[ \t]*\r?\n- context\s*\r?\nNo other text\.)?(\s*(?:<StatusPlaceHolderImpl\s*\/>\s*)?)$/.exec(text);
    if (!wrapper || /<\/?tool_call\b/i.test(wrapper[1])) return null;
    // JSON strings occasionally contain literal line breaks or tabs.
    // Escape only control characters inside strings; decoded content stays identical.
    let quoted = false;
    let escaped = false;
    let normalized = '';
    for (const char of wrapper[1]) {
        if (quoted && !escaped && char.charCodeAt(0) < 32) {
            normalized += JSON.stringify(char).slice(1, -1);
            continue;
        }
        normalized += char;
        if (escaped) escaped = false;
        else if (quoted && char === '\\') escaped = true;
        else if (char === '"') quoted = !quoted;
    }
    wrapper[1] = normalized;
    const field = /"(?:game_content|content)"\s*:\s*("(?:[^"\\]|\\[^])*")\s*\}{1,2}\s*$/.exec(wrapper[1]);
    try {
        let content;
        if (field && !/[\r\n]/.test(field[1])) {
            content = JSON.parse(field[1]);
        } else {
            const image = /<bbi_image>\s*[^<>]*(?:<size>[^<>]*<\/size>\s*[^<>]*)?<\/bbi_image>\s*$/.exec(wrapper[1]);
            if (!image) return null;
            const reply = JSON.parse(wrapper[1].slice(0, image.index) + '}');
            if (reply.name !== 'soliumbra_reply' || typeof reply.arguments?.game_content !== 'string') return null;
            content = reply.arguments.game_content + '\n' + image[0].trimEnd();
        }
        if (!/<(game|content|dream_plot)>\s*[^]+?<\/\1>/.test(content)) return null;
        const normal = repairTags(content);
        if (normal.error || normal.insertions.length) return null;
        const variableBlocks = [...content.matchAll(/<UpdateVariable>/g)];
        const patches = [...content.matchAll(/<JSONPatch>\s*([^]*?)\s*<\/JSONPatch>/g)];
        if (variableBlocks.length !== patches.length || patches.some(patch => !Array.isArray(JSON.parse(patch[1])))) return null;
        return content + wrapper[2];
    } catch {
        return null;
    }
}
