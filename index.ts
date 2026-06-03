import fastify from "fastify"
import { Type, type Static } from "@sinclair/typebox"

// ═══════════════════════════════════════════════════
// TypeBox Schema —— 运行时校验 + 编译时类型推导
// ═══════════════════════════════════════════════════

const QuerySchema = Type.Object({
  username: Type.String(),
  password: Type.String({ minLength: 6 }),
})

const HeadersSchema = Type.Object({
  "h-custom": Type.String(),
})

// ── 从 Schema 推导 TS 类型 ──
type QueryType = Static<typeof QuerySchema>
type HeadersType = Static<typeof HeadersSchema>

// ── Reply 类型映射（按 HTTP 状态码） ──
type ReplyType = {
  200: { success: boolean }
  302: { url: string }
  "4xx": { error: string }
}

const server = fastify()

server.get<{
  Querystring: QueryType
  Headers: HeadersType
  Reply: ReplyType
}>(
  "/",
  {
    // TypeBox Schema 用于 Fastify 运行时校验
    schema: {
      querystring: QuerySchema,
      headers: HeadersSchema,
    },
  },
  async (request, reply) => {
    // request.query 类型来自 Static<typeof QuerySchema>
    const { username, password } = request.query
    console.log(`username: ${username}, password: ${password}`)

    // request.headers 类型来自 Static<typeof HeadersSchema>
    const customHeader = request.headers["h-custom"]
    console.log(`custom header: ${customHeader}`)

    return reply.status(200).send({ success: true })
  },
)

server.listen({ port: 8080 }, (err, address) => {
  if (err) {
    console.error(err)
    process.exit(1)
  }
  console.log(`Server listening at ${address}`)
})
