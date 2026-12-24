/**
 * @module core/text-normalize
 * @description 划词朗读与查词文本轻量清洗、断行修复。
 *
 * 重点解决在 Bob 中查词、读论文、PDF 或 Markdown 划词时的常见听感破坏问题：
 * 1. 英文 PDF 行尾连字符断词（如 `transfor-\nmation` → `transformation`）；
 * 2. 段内硬换行导致 TTS 每行末尾强行降调停顿（保留双换行作为真正段落分隔）；
 * 3. Markdown 语法符号、多行代码块、论文引用角标（如 `[1]`、`[12, 13]`）与超长 URL 噪声；
 * 4. 查词/短词组误带的首尾引号、括号、逗号及 `snake_case` 变量名。
 */

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const CJK_SENTENCE_END_RE = /[。！？；：]$/;

/**
 * 清理 Markdown 语法、代码块、论文数字引用角标与超长 URL，保留人类可读正文。
 */
function cleanMarkdownAndNoise(text: string): string {
    return text
        // 跳过多行 Markdown 代码块，避免逐字符朗读大括号与符号（若整段全是代码，外层会兜底保留原文）
        .replace(/```[\s\S]*?```/g, ' ')
        // Markdown 链接 `[文本](https://...)` 仅保留可读文本
        .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, '$1')
        // 过滤论文/维基常见数字引用角标，如 `[1]`、`[12, 13]`、`[1-3]`
        .replace(/\[\s*\d+(?:\s*[-–,]\s*\d+)*\s*\]/g, '')
        // 裸 URL 仅保留主机名，避免逐字母念出几十个随机路径字符
        .replace(/https?:\/\/([a-zA-Z0-9.-]+)(?:\/[^\s)\]}'"，。！？；、]*)?/g, '$1')
        // 去除行首 Markdown 标题井号与引用符号
        .replace(/^[ \t]*(?:#{1,6}|>+)[ \t]+/gm, '')
        // 去除常见行内强调/代码包裹符号（保留正文）
        .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
        .replace(/`([^`\n]+)`/g, '$1')
        // 将编程中常见的 snake_case 标识符拆为空格，便于自然朗读
        .replace(/\b([A-Za-z0-9]+)_([A-Za-z0-9_]+)\b/g, (_m, a: string, b: string) => `${a} ${b.replace(/_/g, ' ')}`);
}

/**
 * 针对划词查单个词或极短词组（无换行、≤ 4 个英文词）清理误带的首尾标点与引号，
 * 避免末尾逗号导致 TTS 用“句子未完”的升调而非标准词典降调朗读。
 */
function polishShortLookupPhrase(text: string): string {
    if (text.includes('\n')) return text;
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 4) return text;
    // 保留问号/感叹号以尊重疑问或感叹短句，仅剥离误带的引号、括号、逗号、分号、冒号。
    const stripped = text
        .replace(/^[\s"'`“”‘’()[\]{}<>《》【】「」『』,;:，；：]+/, '')
        .replace(/[\s"'`“”‘’()[\]{}<>《》【】「」『』,;:，；：]+$/, '')
        .trim();
    return stripped || text;
}

/**
 * 合并单个自然段内部的异常硬换行。
 */
function normalizeParagraphLines(paragraph: string): string {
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

        if (CJK_SENTENCE_END_RE.test(current)) {
            segments.push(current);
            current = next;
            continue;
        }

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
 */
export function normalizeTextForSpeech(rawText: string): string {
    const trimmed = rawText.trim();
    if (!trimmed) return '';

    const unified = trimmed.replace(/\r\n?/g, '\n');
    const cleaned = cleanMarkdownAndNoise(unified);

    const paragraphs = cleaned
        .split(/\n[ \t]*\n+/)
        .map((p) => normalizeParagraphLines(p))
        .filter((p) => p.length > 0);

    const joined = paragraphs
        .join('\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/ +([.,!?;:])/g, '$1')
        .trim();

    if (!joined) return trimmed;
    return polishShortLookupPhrase(joined);
}
