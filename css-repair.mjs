// Only repair missing trailing rule braces. Never rewrite CSS declarations or selectors.
export function repairTrailingCss(source, parse) {
    if (typeof source !== 'string' || source.length > 250000) return null;
    let depth = 0;
    let quote = '';
    let comment = false;
    let parentheses = 0;
    let brackets = 0;
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        const next = source[i + 1];
        if (comment) {
            if (c === '*' && next === '/') { comment = false; i++; }
            continue;
        }
        if (quote) {
            if (c === '\\') i++;
            else if (c === quote) quote = '';
            continue;
        }
        if (c === '/' && next === '*') { comment = true; i++; continue; }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c === '\\') { i++; continue; }
        if (c === '(') parentheses++;
        else if (c === ')') { if (--parentheses < 0) return null; }
        else if (c === '[') brackets++;
        else if (c === ']') { if (--brackets < 0) return null; }
        else if (!parentheses && !brackets && c === '{') depth++;
        else if (!parentheses && !brackets && c === '}') { if (--depth < 0) return null; }
    }
    if (quote || comment || parentheses || brackets || depth < 1 || depth > 8) return null;
    const repaired = source + '\n' + '}'.repeat(depth);
    try {
        const ast = parse(repaired);
        if (ast?.stylesheet?.parsingErrors?.length) return null;
        return { repaired, closures: depth, ast };
    } catch {
        return null;
    }
}

// Build an insertion-only candidate for a missing rule closer before the next
// selector. This is a proposal, never an automatic interpretation of CSS nesting.
export function suggestCssRepair(source, parse) {
    if (typeof source !== 'string' || source.length > 50000) return null;
    const stack = [];
    const pairs = [];
    const insertions = [];
    let quote = '', comment = false, boundary = 0;
    for (let i = 0; i < source.length; i++) {
        const c = source[i], next = source[i + 1];
        if (comment) { if (c === '*' && next === '/') { comment = false; i++; } continue; }
        if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
        if (c === '/' && next === '*') { comment = true; i++; continue; }
        if (c === '"' || c === "'") { quote = c; continue; }
        if (c === '\\') { i++; continue; }
        if (c === '(' || c === '[') { pairs.push(c); continue; }
        if (c === ')' || c === ']') {
            if (pairs.pop() !== (c === ')' ? '(' : '[')) return null;
            continue;
        }
        if (pairs.length) continue;
        if (c === ';') { boundary = i + 1; continue; }
        if (c === '{') {
            const header = source.slice(boundary, i).replace(/\/\*[\s\S]*?\*\//g, '').trim();
            if (!header) return null;
            if (stack.at(-1) === 'declarations') {
                // A complete declaration followed by a new selector is the
                // narrow case in which we can propose an intervening '}'.
                if (source[boundary - 1] !== ';' || header.startsWith('@')
                    || /[;{}]/.test(header)) return null;
                insertions.push({ at: boundary, text: '\n}', reason: '下一条选择器之前' });
                stack.pop();
            }
            const container = /^@(?:media|supports|layer|container|document|scope|starting-style|(?:-\w+-)?keyframes)\b/i.test(header);
            stack.push(container ? 'rules' : 'declarations');
            boundary = i + 1;
        } else if (c === '}') {
            if (!stack.length) return null;
            stack.pop();
            boundary = i + 1;
        }
        if (insertions.length > 8) return null;
    }
    if (quote || comment || pairs.length || !insertions.length
        || insertions.length + stack.length > 8) return null;
    if (stack.length) insertions.push({ at: source.length, text: '\n' + '}'.repeat(stack.length), reason: '样式末尾' });
    let repaired = source;
    for (const item of insertions.slice().reverse()) {
        repaired = repaired.slice(0, item.at) + item.text + repaired.slice(item.at);
    }
    try {
        const ast = parse(repaired);
        if (ast?.stylesheet?.parsingErrors?.length) return null;
        return { repaired, insertions, ast };
    } catch { return null; }
}

export function installCssRepair(css, enabled, lookupApproved = () => null) {
    if (css.__rpCssRepairState) return css.__rpCssRepairState;
    const parse = css.parse;
    const state = { repaired: 0, failed: 0, capture: false, pending: new Map() };
    css.parse = function (source, options) {
        try {
            return parse.call(this, source, options);
        } catch (error) {
            if (!enabled()) throw error;
            const approved = lookupApproved(source);
            if (typeof approved === 'string' && approved !== source) {
                try {
                    const ast = parse.call(this, approved, options);
                    if (!ast?.stylesheet?.parsingErrors?.length) { state.repaired++; return ast; }
                } catch { /* Ignore an obsolete approval if the parser changed. */ }
            }
            const result = /missing ['"]?\}['"]?/i.test(error?.message ?? '')
                ? repairTrailingCss(source, value => parse.call(this, value, options)) : null;
            if (!result) {
                state.failed++;
                if (state.capture && state.pending.size < 12) {
                    const candidate = suggestCssRepair(source, value => parse.call(this, value, options));
                    if (candidate) state.pending.set(source, candidate);
                }
                throw error;
            }
            state.repaired++;
            return result.ast;
        }
    };
    css.__rpCssRepairState = state;
    return state;
}
