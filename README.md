# DomainPilot

面向汽车域控开发的分层工作流工作台。可以通过文字或语音提出需求，查看需求分析、架构设计、代码生成和测试过程，并沿节点追踪故障。台架和实车验证需要相应设备及实际测试证据。

## Windows 离线部署

1. 从 [Releases](https://github.com/guanlinyi/DomainPilot/releases/latest) 下载 **DomainPilot-Flow-V2-Win-x64.zip** 和同名 .sha256 文件。GitHub 自动生成的 Source code 压缩包只含源码。
2. 核对 SHA-256 后解压完整包，双击 `flow-v2/启动工作流.cmd`，保留命令行窗口。
3. 打开工作台。

http://127.0.0.1:8791/

4. 在终端的执行模式菜单打开“模型与后端设置”，配置内网 OpenAI 兼容 API 或已配置的 Codex CLI。使用“测试已保存的后端”确认能收到实际回复。

[部署、接入 API 和操作指南](flow-v2/公司部署与使用.md) · [运行依赖](flow-v2/requirement.txt)

## 语音和开发环境

Qwen3-ASR 负责最终转写，Zipformer 提供实时草稿，Silero VAD 检测说话起止，MeloTTS 负责短句播报。语音在本机 CPU 运行，提交的文字和工程上下文由所选模型服务处理。

使用源码开发时，可先解压同一版本的 Release，再在解压目录中使用对应的源码。便携 Node、Zig、语音权重和原生依赖由 Release 提供。请将 API 密钥保留在本机，避免提交工程资料和生成结果。
