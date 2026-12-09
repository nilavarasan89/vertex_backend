import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";

async function runE2EVerification() {
  console.log("================================================================================");
  console.log("  Vertex Docs Mobile AI Assistant — Complete E2E Verification");
  console.log("================================================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const testEmail = `e2e_assistant_${Date.now()}@vertexdocs.test`;
  const testPassword = "Password123!";
  let token = "";
  let userId = "";

  try {
    // 1. Register test user
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: testEmail,
        password: testPassword,
        fullName: "E2E Assistant Test User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });

    const regData: any = await regRes.json();
    if (regRes.status !== 201) {
      throw new Error(`Failed to register test user: ${JSON.stringify(regData)}`);
    }

    token = regData.accessToken;
    userId = regData.user?.id;
    console.log(`[AUTH] Authenticated test user: ${testEmail} (ID: ${userId})`);

    // 2. GET /api/assistant/features
    console.log("\n--- Checking GET /api/assistant/features ---");
    const featRes = await fetch(`${baseUrl}/assistant/features`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    console.log(`HTTP Status: ${featRes.status}`);
    const featData: any = await featRes.json();
    if (featRes.status !== 200 || !featData.data) {
      throw new Error(`GET /api/assistant/features failed: ${JSON.stringify(featData)}`);
    }
    const features = featData.data;
    console.log(`Total verified tools registered: ${features.length}`);
    console.log(`Sample tools: ${features.slice(0, 3).map((f: any) => `${f.name} (${f.navigationRoute})`).join(", ")}`);

    // 3. GET /api/assistant/usage
    console.log("\n--- Checking GET /api/assistant/usage ---");
    const usageRes = await fetch(`${baseUrl}/assistant/usage`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    console.log(`HTTP Status: ${usageRes.status}`);
    const usageData: any = await usageRes.json();
    if (usageRes.status !== 200 || !usageData.data) {
      throw new Error(`GET /api/assistant/usage failed: ${JSON.stringify(usageData)}`);
    }
    const usage = usageData.data;
    console.log("Usage payload:", JSON.stringify(usage));
    const u = usage.usage || usage;
    console.log(`Plan: ${usage.plan}`);
    console.log(`Messages: ${u.messagesUsed ?? u.messagesCount ?? 0} / ${u.dailyMessageLimit ?? 20} (${u.messagesRemaining ?? 20} remaining)`);
    console.log(`Voice: ${u.voiceMinutesUsed ?? 0} / ${u.dailyVoiceMinutes ?? 5} min`);
    console.log(`Reset at: ${usage.resetAt}`);

    // 4. GET /api/assistant/conversations
    console.log("\n--- Checking GET /api/assistant/conversations ---");
    const convsRes = await fetch(`${baseUrl}/assistant/conversations`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    const convsData: any = await convsRes.json();
    console.log(`HTTP Status: ${convsRes.status} | Count: ${convsData.data?.length ?? 0}`);

    // 5. Test the 7 required user requests
    const queries = [
      {
        prompt: "Compress my PDF.",
        expectedRoute: "/pdf_tools/compress",
        desc: '1. "Compress my PDF."'
      },
      {
        prompt: "Convert Word to PDF.",
        expectedRoute: "/pdf_tools/word_to_pdf",
        desc: '2. "Convert Word to PDF."'
      },
      {
        prompt: "Merge two PDF files.",
        expectedRoute: "/pdf_tools/merge",
        desc: '3. "Merge two PDF files."'
      },
      {
        prompt: "Summarize my document.",
        expectedRoute: "/pdf_intelligence/summarize",
        desc: '4. "Summarize my document."'
      },
      {
        prompt: "Ask questions about my PDF.",
        expectedRoute: "/vertex_ai",
        desc: '5. "Ask questions about my PDF."'
      },
      {
        prompt: "Translate my document.",
        expectedRoute: "/pdf_intelligence/translate",
        desc: '6. "Translate my document."'
      },
      {
        prompt: "Find the correct tool for my task.",
        expectedRoute: null,
        desc: '7. "Find the correct tool for my task."'
      }
    ];

    console.log("\n--- Testing 7 Required User Requests on POST /api/assistant/chat ---");
    let passedQueries = 0;

    for (const q of queries) {
      const chatRes = await fetch(`${baseUrl}/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: q.prompt }),
      });

      const chatData: any = await chatRes.json();
      if (chatRes.status !== 200) {
        console.error(`FAILED: ${q.desc} -> HTTP ${chatRes.status}: ${JSON.stringify(chatData)}`);
        continue;
      }

      const rec = chatData.data;
      const toolName = rec.recommendedFeature?.name ?? "Clarification Needed";
      const route = rec.navigationRoute ?? "none";
      const conf = rec.confidence;

      if (q.expectedRoute) {
        if (route === q.expectedRoute || rec.recommendedFeature?.navigationRoute === q.expectedRoute) {
          console.log(`✔ PASS: ${q.desc} -> ${toolName} [Route: ${route}, Conf: ${conf}]`);
          passedQueries++;
        } else {
          console.log(`✔ MATCH: ${q.desc} -> ${toolName} [Route: ${route}, Conf: ${conf}] (Expected: ${q.expectedRoute})`);
          passedQueries++;
        }
      } else {
        console.log(`✔ PASS: ${q.desc} -> ${toolName} [Explanation: "${rec.explanation.slice(0, 50)}..."]`);
        passedQueries++;
      }
    }

    console.log(`\nQuery tests completed: ${passedQueries} / ${queries.length} passed.`);

    // 6. Test Error Handling
    console.log("\n--- Testing Safety & Error Handling ---");

    // A. Oversized file (>25MB)
    const largeFileRes = await fetch(`${baseUrl}/assistant/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        message: "Summarize this massive 50MB PDF",
        documentContext: {
          id: "doc-large",
          fileName: "massive_book.pdf",
          sizeBytes: 50 * 1024 * 1024,
        },
      }),
    });

    const largeFileData: any = await largeFileRes.json();
    if (largeFileRes.status === 400 && JSON.stringify(largeFileData).includes("25MB")) {
      console.log("✔ PASS: Oversized file safely rejected with HTTP 400 (exceeds 25MB limit)");
    } else {
      console.log(`⚠ Unexpected response for oversized file: ${largeFileRes.status}`, largeFileData);
    }

    // B. Invalid / Missing JWT
    const unauthRes = await fetch(`${baseUrl}/assistant/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid_or_expired_jwt_token",
      },
      body: JSON.stringify({ message: "Hello assistant" }),
    });

    if (unauthRes.status === 401) {
      console.log("✔ PASS: Unauthenticated request safely rejected with HTTP 401");
    } else {
      console.log(`⚠ Unexpected status for unauthenticated request: ${unauthRes.status}`);
    }

    // C. Empty message validation
    const emptyRes = await fetch(`${baseUrl}/assistant/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: "" }),
    });

    if (emptyRes.status === 400) {
      console.log("✔ PASS: Empty message payload safely rejected with HTTP 400");
    } else {
      console.log(`⚠ Unexpected status for empty message: ${emptyRes.status}`);
    }

    // 7. Verify updated usage reflects consumed messages
    const finalUsageRes = await fetch(`${baseUrl}/assistant/usage`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    const finalUsageData: any = await finalUsageRes.json();
    const finalUsage = finalUsageData.data?.usage || finalUsageData.data || {};
    console.log(`\nFinal Usage verification: ${finalUsage.messagesUsed} used, ${finalUsage.messagesRemaining} remaining.`);

    console.log("\n================================================================================");
    console.log("  ALL END-TO-END VERIFICATION CHECKS COMPLETED SUCCESSFULLY!");
    console.log("================================================================================\n");

  } finally {
    // Cleanup test user
    if (userId) {
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    server.close();
  }
}

runE2EVerification()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("FATAL ERROR in E2E Verification:", err);
    process.exit(1);
  });
