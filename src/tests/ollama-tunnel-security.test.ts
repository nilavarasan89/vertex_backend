import assert from "assert";
import http from "http";
import { env } from "../config/environment";
import { OllamaService } from "../services/ollama.service";

async function runTests() {
  console.log("Running Backend Ollama Tunnel Security & Auth Forwarding Tests...");

  const prevBaseUrl = env.OLLAMA_BASE_URL;
  const prevApiKey = env.OLLAMA_API_KEY;
  const prevModel = env.OLLAMA_MODEL;
  const prevTunnelEnabled = env.OLLAMA_TUNNEL_ENABLED;
  const prevTunnelAccessMode = env.OLLAMA_TUNNEL_ACCESS_MODE;
  const prevAllowedEmails = env.OLLAMA_TUNNEL_ALLOWED_EMAILS;

  let capturedAuthHeader: string | undefined;
  const mockServer = http.createServer((req, res) => {
    capturedAuthHeader = req.headers.authorization;
    if (req.method === "GET" && req.url === "/api/tags") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "qwen3:1.7b", model: "qwen3:1.7b" }] }));
      return;
    }
    if (req.method === "POST" && req.url === "/api/chat") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw);
        if (body.stream) {
          res.writeHead(200, { "Content-Type": "application/x-ndjson" });
          res.write(JSON.stringify({ message: { thinking: "thought", content: "Hi" }, done: false }) + "\n");
          res.end(JSON.stringify({ message: { content: "!" }, done: true, eval_count: 5 }) + "\n");
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            model: body.model,
            message: { role: "assistant", content: "Authenticated reply", thinking: "qwen3 thought" },
            eval_count: 7,
            prompt_eval_count: 3,
          })
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const addr = mockServer.address() as { port: number };
  const mockUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const secretToken = "super_secret_proxy_token_1234567890_abcdef";
    (env as any).OLLAMA_BASE_URL = mockUrl;
    (env as any).OLLAMA_API_KEY = secretToken;
    (env as any).OLLAMA_MODEL = "qwen3:1.7b";

    // 1. Authorization header forwarded to configured OLLAMA_BASE_URL
    capturedAuthHeader = undefined;
    const status = await OllamaService.getStatus();
    assert.strictEqual(status.status, "READY");
    assert.strictEqual(capturedAuthHeader, `Bearer ${secretToken}`);
    console.log("[PASS] 1. Authorization Bearer header forwarded to trusted OLLAMA_BASE_URL");

    // 2. Chat preserves Qwen3 thinking & auth header
    capturedAuthHeader = undefined;
    const chatRes = await OllamaService.chat({
      messages: [{ role: "user", content: "Hello" }],
    });
    assert.strictEqual(chatRes.text, "Authenticated reply");
    assert.strictEqual(chatRes.thinking, "qwen3 thought");
    assert.strictEqual(chatRes.model, "qwen3:1.7b");
    assert.strictEqual(capturedAuthHeader, `Bearer ${secretToken}`);
    console.log("[PASS] 2. Chat forwards auth header and preserves Qwen3 thinking");

    // 3. Streaming preserves Qwen3 thinking & auth header
    capturedAuthHeader = undefined;
    const chunks: string[] = [];
    for await (const c of OllamaService.chatStream({ messages: [{ role: "user", content: "Stream" }] })) {
      if (c.content) chunks.push(c.content);
    }
    assert.strictEqual(chunks.join(""), "Hi!");
    assert.strictEqual(capturedAuthHeader, `Bearer ${secretToken}`);
    console.log("[PASS] 3. Streaming forwards auth header and yields chunks");

    // 4. API key is NOT sent to a different loopback port (only to configured OLLAMA_BASE_URL)
    const headersForOtherLocal = OllamaService.buildAuthHeaders("http://127.0.0.1:11434");
    assert.deepStrictEqual(headersForOtherLocal, {});
    console.log("[PASS] 4. OLLAMA_API_KEY is not leaked to non-matching origins");

    // 5. Arbitrary external endpoint URL rejected (SSRF protection)
    let ssrfBlocked = false;
    try {
      OllamaService.resolveTrustedBaseUrl("https://attacker.example.com");
    } catch (err: any) {
      ssrfBlocked = err?.statusCode === 403 && err?.errorType === "OLLAMA_ENDPOINT_FORBIDDEN";
    }
    assert.strictEqual(ssrfBlocked, true, "Expected SSRF endpoint rejection");
    console.log("[PASS] 5. Arbitrary external endpointUrl rejected with 403 OLLAMA_ENDPOINT_FORBIDDEN");

    // 6. Secret redaction in error messages
    const rawErr = `Upstream failed with Bearer ${secretToken} and raw ${secretToken}`;
    const sanitized = OllamaService.sanitizeErrorMessage(rawErr);
    assert.strictEqual(sanitized.includes(secretToken), false);
    assert.ok(sanitized.includes("[REDACTED]"));
    console.log("[PASS] 6. Secret redaction strips OLLAMA_API_KEY and Bearer tokens");

    // 7. Development-only allowlist & authenticated access modes
    (env as any).OLLAMA_TUNNEL_ENABLED = false;
    (env as any).OLLAMA_TUNNEL_ACCESS_MODE = "allowlist";
    (env as any).OLLAMA_TUNNEL_ALLOWED_EMAILS = "dev@vertexdocs.com";
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("dev@vertexdocs.com", "https://abc.trycloudflare.com"), false);
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("anyone@vertexdocs.com", "http://127.0.0.1:11434"), true);

    (env as any).OLLAMA_TUNNEL_ENABLED = true;
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("dev@vertexdocs.com", "https://abc.trycloudflare.com"), true);
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("other@vertexdocs.com", "https://abc.trycloudflare.com"), false);
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("", "https://abc.trycloudflare.com"), false);

    // Authenticated mode: allows any non-empty verified email, rejects missing/empty email or disabled tunnel
    (env as any).OLLAMA_TUNNEL_ACCESS_MODE = "authenticated";
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("other@vertexdocs.com", "https://abc.trycloudflare.com"), true);
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser(undefined, "https://abc.trycloudflare.com"), false);
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("   ", "https://abc.trycloudflare.com"), false);
    (env as any).OLLAMA_TUNNEL_ENABLED = false;
    assert.strictEqual(OllamaService.isTunnelAccessAllowedForUser("other@vertexdocs.com", "https://abc.trycloudflare.com"), false);
    console.log("[PASS] 7. Tunnel access modes (allowlist & authenticated) enforce email, flag, and local preservation");

    console.log("All 7 backend Ollama tunnel security tests passed!");
  } finally {
    (env as any).OLLAMA_BASE_URL = prevBaseUrl;
    (env as any).OLLAMA_API_KEY = prevApiKey;
    (env as any).OLLAMA_MODEL = prevModel;
    (env as any).OLLAMA_TUNNEL_ENABLED = prevTunnelEnabled;
    (env as any).OLLAMA_TUNNEL_ACCESS_MODE = prevTunnelAccessMode;
    (env as any).OLLAMA_TUNNEL_ALLOWED_EMAILS = prevAllowedEmails;
    mockServer.close();
  }
}

runTests().catch((err) => {
  console.error("Backend Ollama tunnel test failed:", err);
  process.exit(1);
});
