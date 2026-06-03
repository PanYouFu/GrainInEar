# JSON Schema 与开发构建流程

> 基于 Fastify + TypeScript 项目的实践笔记

---

## 一、json-schema-to-ts vs TypeBox

两者都为 Fastify 提供了 **JSON Schema → TypeScript 类型** 的桥梁，但思路相反。

### 1. json-schema-to-ts（Schema → Type）

**方向**：先手写 JSON Schema，再用 `FromSchema<typeof schema>` 推导出 TypeScript 类型。

```ts
import { FromSchema } from "json-schema-to-ts"

const querySchema = {
  type: "object",
  properties: {
    username: { type: "string" },
    password: { type: "string", minLength: 6 },
  },
  required: ["username", "password"],
} as const

type QueryType = FromSchema<typeof querySchema>
// → { username: string; password: string }
```

**特点**：写法是纯 JSON 对象，学习成本最低，但手写 JSON Schema 比较冗长。

### 2. TypeBox（Type → Schema）

**方向**：用链式 API 构建 Schema 对象，类型自动推断，同时产出运行时 Schema。

```ts
import { Type, type Static } from "@sinclair/typebox"

const QuerySchema = Type.Object({
  username: Type.String(),
  password: Type.String({ minLength: 6 }),
})

type QueryType = Static<typeof QuerySchema>
// → { username: string; password: string }
```

**特点**：链式 API 简洁，IDE 自动补全友好，类型与 Schema 同源，不会不同步。

### 3. 对比总结

| 维度    | json-schema-to-ts    | TypeBox                       |
| ----- | -------------------- | ----------------------------- |
| 方向    | 写 JSON Schema → 推导类型 | 写 TypeBox 代码 → 产出 Schema + 类型 |
| 写法    | 纯 JSON 对象（冗长）        | 链式 API（简洁，IDE 友好）             |
| 类型推导  | ✔️                   | ✔️（更流畅）                       |
| 运行时校验 | ✗（仅类型层）              | ✔️（自带 validators）             |
| 生态    | Fastify 官方推荐之一       | Fastify 官方推荐之一，社区更大           |
| 学习成本  | 低（就是写 JSON）          | 中（需熟悉 API）                    |

### 4. 为什么选 TypeBox

- **一次编写，双重用途**：同一份代码既是运行时 Schema（传给 Fastify 做校验），也是编译时类型
- **永不偏离**：Schema 和 TypeScript 类型来自同一来源，不存在 "改了 Schema 忘记改类型" 的问题
- **IDE 体验好**：`Type.String()` 有完整的类型提示和补全

---

## 二、JSON Schema 在 Fastify 中的三大好处

不仅仅是类型安全，还有实实在在的**运行时收益**：

### 1. 自动请求校验

```ts
server.get(
  "/",
  {
    schema: {
      querystring: QuerySchema, // TypeBox Schema
      headers: HeadersSchema,
    },
  },
  async (request, reply) => {
    // 不合规的请求已被 Fastify 自动拦截，返回 400
    // 这里拿到的 query / headers 已经是校验后的
  },
)
```

请求参数不符合 Schema 时，Fastify 直接返回 `400 Bad Request`，**不需要手写任何校验代码**。

### 2. 响应序列化加速

Fastify 根据 Schema 预编译 JSON serializer，比原生 `JSON.stringify` 快 **2-3 倍**。

#### 原理：专用 vs 通用

**`JSON.stringify` 每次调用都要在运行时做：**

```
JSON.stringify({ success: true, count: 42 })
                  ↓
    1. 遍历对象的所有 key
    2. 检查每个 value 的类型（string? number? boolean? object?）
    3. 按类型选择格式化方式（加不加引号？要转义吗？嵌套多深？）
    4. 检查是否有 toJSON 方法
    5. 检查循环引用
    6. 拼接字符串
```

即使你的响应结构从来没变过，**每次请求都要走一遍这个通用流程**。

**Fastify 的做法：**

当你在路由选项中提供了 Response Schema：

```ts
schema: {
  response: {
    200: Type.Object({ success: Type.Boolean() })
  }
}
```

Fastify 在**启动时**（不是每次请求）读 Schema，预编译出一个**专用序列化函数**。内部逻辑等价于：

```ts
// Fastify 根据 { success: boolean } 生成的序列化器（示意）
function serialize(obj) {
  return '{"success":' + (obj.success ? "true" : "false") + "}"
}

// 对比 JSON.stringify 的通用实现（极度简化）：
function stringify(obj) {
  // 遍历 key → 判断类型 → 分支处理 → 拼字符串
  // 每个属性都要走这个循环
}
```

#### 为什么更快

| 环节        | `JSON.stringify` | Fastify 编译的序列化器   |
| --------- | ---------------- | ----------------- |
| 属性遍历      | 运行时遍历所有 key      | 编译时确定，代码写死        |
| 类型判断      | 运行时检查每个 value    | 编译时已知类型，直接格式化     |
| 字符串拼接     | 通用缓冲区，动态扩容       | 精确长度的字符串拼接        |
| toJSON 检查 | 每层都检查            | 直接跳过（Schema 保证类型） |
| 循环引用检查    | 每次查表             | 直接跳过（Schema 保证结构） |
| 字符串转义     | 运行时扫描            | 已知字段名，提前内联        |

#### 一句话总结

> `JSON.stringify` 是瑞士军刀 —— 什么都能切，但每次要换刀片。
> Fastify serializer 是流水线专机 —— 只做一种零件，但速度拉满。

用**启动时的一次性开销**（读 Schema → 生成专用函数），换取**每次请求**的序列化速度提升。请求量越大，收益越明显。

### 3. 自动生成 Swagger 文档

配合 `@fastify/swagger` 插件，零成本产出可交互的 API 文档：

```bash
npm install @fastify/swagger @fastify/swagger-ui
```

访问 `http://localhost:8080/docs` 即可看到自动生成的 Swagger 页面。

---

## 三、开发与生产的构建流程

### 开发环境 —— 直接运行 TypeScript

使用 **tsx** 替代传统的 `tsc` 编译 + `node` 运行两步走：

```bash
npm run dev
# → tsx watch index.ts
# 监听文件变化，自动重启
```

对比：

| 方式  | 步骤                                   | 体验          |
| --- | ------------------------------------ | ----------- |
| 旧方式 | 修改 → `tsc` 编译 → `node dist/index.js` | 繁琐，无热重载     |
| tsx | 修改 → 自动重启                            | 流畅，类似前端 HMR |

### 生产环境 —— 预编译后运行

生产环境建议先 `tsc` 构建，再用 `node` 运行产物：

```bash
npm run build   # tsc → dist/
npm start       # node dist/index.js
```

**为什么生产要预编译：**

1. **启动速度** — `tsx` 有 JIT 编译开销，冷启动慢
2. **依赖体积** — 生产镜像不需要带 `tsx` / `typescript`
3. **稳定性** — 预编译的 JS 没有运行时编译的不确定因素

### 文件目录隔离

`tsconfig.json` 配置 `rootDir` + `outDir` 将源码与产物分离：

```json
{
  "compilerOptions": {
    "rootDir": ".",
    "outDir": "./dist"
  }
}
```

`.gitignore` 忽略构建产物：

```gitignore
node_modules
dist/
```

这样源码目录干净，产物被 git 忽略，CI/CD 流程清晰。

### 完整脚本

```json
{
  "scripts": {
    "dev": "tsx watch index.ts",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/index.js"
  }
}
```

| 场景   | 命令                                  |
| ---- | ----------------------------------- |
| 本地开发 | `npm run dev`                       |
| 类型检查 | `npx tsc --noEmit -p tsconfig.json` |
| 生产构建 | `npm run build`                     |
| 生产启动 | `npm start`                         |
