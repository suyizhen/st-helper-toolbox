export const styleProtectionState = { protected: 0, fences: 0 };
const frontendSources = new Map();
let frontendCounter = 0;

export function protectFrontendBlocks(text) {
    return text.replace(/(`{3,}|~{3,})(?:html)?[ \t\r\n]*((?:<!DOCTYPE\s+html\b[^>]*>\s*)?<html\b[\s\S]*?<\/html\s*>)[ \t\r\n]*\1/gi,
        (all, fence, source) => {
            if (source.length > 2000000) return all;
            const token = 'sthelper' + (++frontendCounter).toString(36) + Math.random().toString(36).slice(2);
            if (frontendSources.size >= 32) frontendSources.delete(frontendSources.keys().next().value);
            frontendSources.set(token, source);
            styleProtectionState.fences++;
            return `\n\n<st-helper-frontend data-st-helper-token="${token}"></st-helper-frontend>\n\n`;
        });
}

export function restoreFrontendBlocks(html) {
    return html.replace(/<st-helper-frontend\b[^>]*\bdata-st-helper-token=["']([a-z0-9]+)["'][^>]*>[\s\S]*?<\/st-helper-frontend\s*>/gi,
        (all, token) => {
            const source = frontendSources.get(token);
            if (source === undefined) return all;
            frontendSources.delete(token);
            const escaped = source.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
            return `<pre><code class="language-html">${escaped}</code></pre>`;
        });
}

// ST decodes custom-style through its existing CSS parser and sanitizer.
// Protect complete styles before Markdown can turn indentation into code
// blocks or replace line breaks with HTML. Leave examples and comments alone.
export function protectStyleBlocks(text) {
    const tokens = /(^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[^\n]*$|$(?![\s\S])))|(^[ \t]*~~~[^\n]*\n[\s\S]*?(?:^[ \t]*~~~[^\n]*$|$(?![\s\S])))|(`+[^`\n]*`+)|(<!--[\s\S]*?(?:-->|$(?![\s\S])))|(<style\s*>([\s\S]*?)<\/style\s*>)/gimu;
    return text.replace(tokens, (all, fence, tildeFence, inline, comment, style, source) => {
        if (!style) return all;
        styleProtectionState.protected++;
        // encodeURIComponent leaves *, _, quotes and other punctuation intact;
        // Markdown can still interpret those inside an unknown HTML element.
        const encoded = encodeURIComponent(source).replace(/[!'()*_~.-]/g,
            character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
        return `<custom-style>${encoded}</custom-style>`;
    });
}
