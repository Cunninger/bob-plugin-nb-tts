
## v1.6.0 (2026-12-24)

### 新功能

- 新增 **Azure 官方密钥（`azure-official`）** 通道：支持填写自带 Azure Speech Region + Key（微软免费层每月送 50 万字符），零逆向签名风险，亦可作为免 Key 通道的最终兜底
- Azure Token 升级为 **Stale-While-Revalidate 后台静默续期**：临近过期前 3 分钟窗口内直接零阻塞复用当前有效 Token 并在后台异步刷新，消除每 7 分钟一次的刷新卡顿
- 查词体验专属打磨：新增「查词防吞首音」（对单个词/极短词组前置 120ms 缓冲静音，缓解蓝牙/AirPods 吞首音），自动剥离划词误带的两侧引号/括号/逗号，避免单词念成升调
- 文本清洗升级：自动过滤论文/维基数字引用角标（如 `[1]`、`[12, 13]`）、多行 Markdown 代码块并拆分 `snake_case` 变量名
- 长文本并发分块优先按自然段 `\n\n` 对齐，保护 DragonHD 上下文语调连贯性
- 默认合成方案统一为「Azure 认知服务（推荐）」并按使用频率重排 Bob 设置面板选项，首屏即见最高频配置

### 修复与工程优化

- 移除 `info.json` 遗留的内置图标编号 `121`，使自定义 `icon.png` 正常生效
- 每日通道健康检查工作流新增**恢复自动关闭 Issue** 闭环，并在 README 增加通道健康状态徽章与 Issue 模板
- 补齐 `azure-token`、Edge 二进制帧解析与 `info.json` 清单完整性单元测试

## v1.5.1 (2026-12-23)

### 变更与优化

- 项目正式更名为 **NB TTS**（仓库 `Cunninger/bob-plugin-nb-tts`），使用独立插件标识 `io.cunninger.bob-plugin-nb-tts`
- 重构构建与 `appcast` 更新脚本，统一从 `package.json` 读取包名与安装包产物名称（`bob-plugin-nb-tts-v*.bobplugin`）
- 全面升级中英双语 README，新增项目视觉 Banner、性能实测对比表、音色推荐指南与智能路由架构图

## v1.5.0 (2026-12-23)

### 新功能

- 新增精选微软 **DragonHD**（含最新 V3）高质感美音与英音角色（如 `Ava/Andrew/Sonia/Ryan/Ada/Ollie DragonHD`），并按音色前缀自动匹配 SSML `xml:lang`（如 `en-GB`）
- 默认音质升级至 `48kHz / 192kbps` 保留英文高频齿音与空气感；Edge TTS 遇到 48kHz 自动回落至 Edge 最高档 `24kHz / 160kbps`
- 新增「文本清洗与段落呼吸」：自动修复英文 PDF/网页复制的连字符断词与段内假换行、简化 Markdown/URL，并在 Azure 通道多段落间自动包裹 `<p>` 与自然 `<break>` 停顿
- Azure 通道在默认语速/音调/音量下省略多余 `<prosody>` 标签，保留 DragonHD / Multilingual 原生声学韵律
- 新增英文阅读风格（`narration-professional` / `friendly` / `newscast-casual`）、可调「情感强度（`styleDegree`）」、`±5%` 精细语速档位以及「自定义语音（可选覆盖）」

## v1.4.0 (2026-12-23)

### 新功能

- 自适应小分块 + 滚动并发池：中长文本按有效发音单位切分并发合成，实测 800 字合成耗时降低 60%~70%
- Edge TTS 支持 WebSocket 长连接复用（30s 空闲保活）与受控 2 路并发，连续朗读免重复握手
- 新增「长文本加速与容错」：Edge 长文本或仅 Azure 音色自动借道 Azure 4 路并发提速，且支持失败自动降级兜底
- OpenAI 兼容网关新增 API Key（Bearer 鉴权）、可选 `model` 参数与长文本并发分块
- 新增 `auto` 语种自动识别，补充热门 Multilingual 多语言音色并标注 `[Azure]` 专属音色

### 修复

- 修复 Azure 认知服务 HTTP 401 时不失效旧 Token 及兜底缓存未校验过期时间的问题
- 修复 SSML 未过滤 XML 1.0 非法控制字符、`style="general"` 多余输出 `express-as` 以及 `styledegree="2.0"` 过强的问题
- 修复中文无句号长段在逗号前被生硬截断及闭合引号滞留下一块的问题
- 修复 Edge TTS 面对纯标点/Emoji 空音频盲目重试 4 次及多块合成缺少全局截止时间的问题
- 修复 MP3 多块拼接未剥离后续 ID3v2 头部及错误响应中文预览乱码的问题

## v1.3.0 (2026-12-01)

### 新功能

- Edge TTS 支持长文本分块：超过 1500 字的文本按中英文句子边界拆分，逐块串行合成后拼接音频
- 所有 HTTP 请求按文本长度自适应超时：短文本更快失败，长文本获得更充足的等待时间（此前固定 30 秒）

### 修复

- 修复 OpenAI 兼容网关端点带尾斜杠时路径被重复拼接为 `.../v1/audio/speech/v1/audio/speech` 导致 404 的问题
- 修复长文本分块在英文单词、小数点、缩写和版本号（如 `3.14`、`a.m.`、`v1.2.0`）处被切断的问题
- 修复 HTTP 请求的 `timeout` 参数未生效、Azure 认知服务与体验服务请求固定 30 秒超时的问题
- 补齐 Azure 体验服务与 OpenAI 兼容网关的空文本校验，空文本不再发起无效请求
- SSML 的语速、音调、音量、情感风格属性统一做 XML 转义
- Provider 配置缺失或非法时回退到 Edge TTS，与插件默认方案保持一致

### 说明

- 新增单元测试与 CI 工作流，构建前自动执行类型检查与测试

## v1.2.0 (2026-11-30)

### 新功能

- 新增所有 Provider 通用的音频 LRU 缓存：5 分钟 TTL、最多 10 条，相同请求并发合并
- Edge TTS 超时预算按文本长度自适应：50 个有效发音单位以内 8 秒，最长 55 秒

### 修复

- Edge TTS 重试改为 500ms 起步的指数退避，握手超时改为 4~6 秒，慢握手最多重试一次
- 完善 HTTP 重试、长文本分块、Azure Token 校验和 Provider 兼容性
- 统一 Edge WebSocket 永久错误分类和请求截止时间，避免慢请求重复重试
- 修复 Bob 运行时缺失定时器时 `setTimeout` 不可用的问题
- Edge TTS WebSocket 超时改为跟随本次请求预算，避免长文本被提前截断

### 说明

- 音频缓存仅保存在内存中，根据策略过期或 Bob 重启后自动清空

## v1.1.1 (2026-10-28)

### Fixes

- 修复 Edge TTS 间歇性报「WebSocket 连接失败：`{"code":0,"type":...}`」的问题：微软 `api.msedgeservices.com` 会间歇性以 HTTP 429 拒绝 WebSocket 握手（实测成功率约 50%~85%，响应体为空且没有 `Retry-After`）。现在连接阶段失败会自动按指数退避重试，最多 4 次（200 / 400 / 800ms + 抖动）；服务端明确拒绝的错误（如 `Unsupported voice`）不重试。
- Edge TTS 错误提示可读化：不再直接输出 Bob 原生层错误对象的 JSON，改为提取可读描述（如「服务端拒绝握手（HTTP 状态非 101，常见于限流 429 或封禁 403）」）；命中 429 时提示「服务端限流」，重试耗尽时附带尝试次数。
- Edge TTS 新增 10 秒握手超时与连接关闭（`listenClose`）处理，避免服务端拒绝连接时一直等到插件超时。

## v1.1.0 (2026-10-13)

### Fixes

- 更新 Edge TTS 合成端点
- 修复 Edge TTS 合成报 403 的问题：微软自 2026 年 10 月起下线旧合成端点，合成 WebSocket 迁移至 `api.msedgeservices.com/tts/cognitiveservices/websocket/v1`（Token 改以 `Ocp-Apim-Subscription-Key` 参数传递，签名与请求头不变，音频输出不变）。

## v1.0.0 (2026-05-26)

### Features

- 支持 Edge TTS、Azure 认知服务、Azure 体验服务和 OpenAI 兼容网关四种合成方案。
- 支持简体中文、繁体中文、英语、日语、韩语常用语音。
- 支持情感风格、语速、音调、音量和输出音质配置。
- 支持长文本自动分块、并发合成和音频拼接。
- 内置 429 限流和 5xx 服务端错误的指数退避重试。
