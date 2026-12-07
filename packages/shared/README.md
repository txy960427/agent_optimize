# @agent-optimize/shared

前后端共用包。消费方用包名导入，例如：

```ts
import { parseAssistVerdict } from '@agent-optimize/shared/assist-verdict.mjs';
```

兼容层：现有实现仍是 `.mjs` + 平行 `.d.mts`。删除期限：**2027-01-31**。之后只保留 TypeScript 源码与构建产物，不再手写双文件。
