# 安全维护

| 版本线 | 分支 | npm 标签 | 维护范围 |
| --- | --- | --- | --- |
| 3.x | `main` | `latest` | 新功能、缺陷和安全修复 |
| 2.x LTS | `lts/2.x` | `lts` | 适用的安全修复及必要的兼容性调整 |

新项目请使用 3.x。尚不能迁移的 2.x 项目请使用最新的 2.x 补丁版本，
保留原有的 TanStack 编译器组合；升级到 3.x 前请阅读
[迁移指南](https://github.com/zixiao-labs/Nasti/blob/main/MIGRATION_3.0.md)。
LTS 不跟进 3.x 的新功能或实验 API 迁移。

修复 3.x 安全问题时，请检查 2.x 是否受影响。若适用，向 `lts/2.x` 单独提交
最小修复和回归测试。使用 2.x 自己的锁文件和 pnpm 版本运行 `pnpm audit`，
验证冻结安装、构建、类型检查和 Node.js 测试。发布包的运行时依赖还需检查
`package.json` 的版本下限，不能只更新工作区锁文件。

首次创建 `lts/2.x` 时，请以已发布的 `v2.11.1` 标签为起点，而不是 `main`。
该标签的发布工作流默认更新 `latest`。推送新的 `v2.*` 标签前，先在维护分支的
发布工作流中校验 Git 标签与包版本一致，并使用 `npm publish --tag lts`，
避免覆盖 `latest`。

请通过仓库的 [Security 页面](https://github.com/zixiao-labs/Nasti/security)
私下报告安全问题，不要在公开 issue 中粘贴密钥、用户数据或未修复漏洞的细节。
