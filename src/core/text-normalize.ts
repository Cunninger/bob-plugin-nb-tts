/**
 * @module core/text-normalize
 * @description 划词朗读文本轻量清洗与断行修复。
 *
 * 重点解决在 Bob 中从 PDF、网页、论文或 Markdown 划词复制时的常见听感破坏问题：
 * 1. 英文 PDF 行尾连字符断词（如 `transfor-\nmation` → `transformation`）；
 * 2. 段内硬换行导致 TTS 每行末尾强行降调停顿（保留双换行作为真正段落分隔）；
 * 3. Markdown 语法符号与超长 URL 逐字母朗读噪声。
 */

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const CJK_SENTENCE_END_RE = /[。！？；：]$/;

/**
 * 清理行内 Markdown 语法与超长 URL，保留人类可读正文。
 */
function cleanMarkdownAndUrls(text: string): string {
    return text
        // Markdown 链接 `[文本](https://...)` 仅保留可读文本
        .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, '$1')
        // 裸 URL 仅保留主机名，避免逐字母念出几十个随机路径字符
        .replace(/https?:\/\/([a-zA-Z0-9.-]+)(?:\/[^\s)\]}'"，。！？；、]*)?/g, '$1')
        // 去除行首 Markdown 标题井号与引用符号
        .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]+/gm, '')
        // 去除常见行内强调/代码包裹符号（保留正文）
        .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
        .replace(/`([^`\n]+)`/g, '$1');
}

/**
 * 合并单个自然段内部的异常硬换行。
 */
function normalizeParagraphLines(paragraph: string): string {
    // 1. 还原英文行尾连字符断词（如 `inter-\nnational` → `international`）
    const dehyphenated = paragraph.replace(/([A-Za-z])-[ \t]*\n[ \t]*([a-z])/g, '$1$2');
    const lines = dehyphenated
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (lines.length <= 1) {
        return lines[0] || '';
    }

    const segments: string[] = [];
    let current = lines[0];

    for (let i = 1; i < lines.length; i++) {
        const next = lines[i];
        const prevChar = current[current.length - 1];
        const nextChar = next[0];

        // 中文句末标点后换行保留为独立段落停顿，保留清晰节奏
        if (CJK_SENTENCE_END_RE.test(current)) {
            segments.push(current);
            current = next;
            continue;
        }

        // 两侧均为中日韩文字时直接拼接；含西文时用单空格连接
        if (CJK_CHAR_RE.test(prevChar) && CJK_CHAR_RE.test(nextChar)) {
            current += next;
        } else {
            current += ' ' + next;
        }
    }

    if (current) {
        segments.push(current);
    }

    return segments.join('\n\n');
}

/**
 * 对待朗读文本执行轻量清洗与段落归一化。
 *
 * - 双换行（空行）保留为 `\n\n` 作为真正段落边界（供 SSML `<p>` + `<break>` 使用）；
 * - 单换行按中英文语义自然合并，修复 PDF/网页复制导致的卡顿断句；
 * - 若清洗后意外为空，返回原文本的 `trim()` 兜底。
 */
export function normalizeTextForSpeech(rawText: string): string {
    const trimmed = rawText.trim();
    if (!trimmed) return '';

    const unified = trimmed.replace(/\r\n?/g, '\n');
    const cleaned = cleanMarkdownAndUrls(unified);

    const paragraphs = cleaned
        .split(/\n[ \t]*\n+/)
        .map((p) => normalizeParagraphLines(p))
        .filter((p) => p.length > 0);

    const result = paragraphs
        .join('\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();

    return result || trimmed;
}
