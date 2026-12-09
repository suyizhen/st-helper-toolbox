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

export function installCssRepair(css, enabled) {
    if (css.__rpCssRepairState) return css.__rpCssRepairState;
    const parse = css.parse;
    const state = { repaired: 0, failed: 0 };
    css.parse = function (source, options) {
        try {
            return parse.call(this, source, options);
        } catch (error) {
            if (!enabled()) throw error;
            const result = /missing ['"]?\}['"]?/i.test(error?.message ?? '')
                ? repairTrailingCss(source, value => parse.call(this, value, options)) : null;
            if (!result) { state.failed++; throw error; }
            state.repaired++;
            return result.ast;
        }
    };
    css.__rpCssRepairState = state;
    return state;
}
