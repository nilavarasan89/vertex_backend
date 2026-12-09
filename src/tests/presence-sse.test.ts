import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { hashPassword } from "../utils/password";
import { signAccessToken } from "../utils/token";
import { PRESENCE_ONLINE_WINDOW_MS } from "../services/presence.service";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runPresenceAndSseTests() {
  console.log("=================================================");
  console.log("  JM Vertex Docs — Presence & Event-Driven SSE");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const ts = Date.now();
  const adminEmail = `presence-admin-${ts}@example.com`;
  const userEmail = `presence-user-${ts}@example.com`;
  const password = "PresenceTestPassword123!";
  let adminId = "";
  let userId = "";
  let passed = 0;
  let failed = 0;

  async function runCase(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      passed++;
      console.log(`✅ ${name}`);
    } catch (err: any) {
      failed++;
      console.error(`❌ ${name}: ${err.message}`);
    }
  }

  try {
    const pwHash = await hashPassword(password);
    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash: pwHash,
        fullName: "Presence Super Admin",
        role: "SUPER_ADMIN",
        isActive: true,
        termsAcceptedAt: new Date(),
        termsVersion: "1.0.0",
        privacyNoticeAckAt: new Date(),
        privacyPolicyVersion: "1.0.0",
      },
    });
    adminId = admin.id;

    // Register normal user via API to create active RefreshToken + initial heartbeat
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userEmail,
        password,
        fullName: "Presence Normal User",
        termsAccepted: true,
        privacyNoticeAcknowledged: true,
      }),
    });
    const regData = (await regRes.json()) as any;
    assert(regRes.status === 201, `User register failed: ${regRes.status}`);
    userId = regData.user.id;
    const userAccessToken = regData.accessToken as string;
    const userRefreshToken = regData.refreshToken as string;
    const adminAccessToken = signAccessToken({
      id: admin.id,
      email: admin.email,
      role: admin.role,
    });

    await runCase("1. Unauthenticated heartbeat returns 401 and normal USER cannot access /admin/presence", async () => {
      const unauth = await fetch(`${baseUrl}/auth/heartbeat`, { method: "POST" });
      assert(unauth.status === 401, `Expected 401, got ${unauth.status}`);

      const forbidden = await fetch(`${baseUrl}/admin/presence`, {
        headers: { Authorization: `Bearer ${userAccessToken}` },
      });
      assert(forbidden.status === 403, `Expected 403 for USER, got ${forbidden.status}`);
    });

    await runCase("2. Heartbeat marks user ONLINE with active session count and no sensitive fields", async () => {
      const hb = await fetch(`${baseUrl}/auth/heartbeat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${userAccessToken}` },
      });
      assert(hb.status === 200, `Heartbeat expected 200, got ${hb.status}`);

      const presRes = await fetch(`${baseUrl}/admin/presence`, {
        headers: { Authorization: `Bearer ${adminAccessToken}` },
      });
      assert(presRes.status === 200, `Presence expected 200, got ${presRes.status}`);
      const json = (await presRes.json()) as any;
      const d = json.data;
      assert(d.onlineCount >= 1, "Expected at least 1 online user");
      assert(d.activeSessionsCount >= 1, "Expected activeSessionsCount >= 1");

      const found = (d.onlineUsers as any[]).filter((u) => u.id === userId);
      assert(found.length === 1, "User must appear exactly once in onlineUsers (no duplicates)");
      assert(found[0].email === userEmail, "Email must match");
      assert(found[0].passwordHash === undefined, "Must never expose passwordHash");
    });

    await runCase("3. Stale presence beyond 90s transitions user to OFFLINE", async () => {
      await prisma.userPresence.update({
        where: { userId },
        data: { lastSeenAt: new Date(Date.now() - PRESENCE_ONLINE_WINDOW_MS - 10_000) },
      });
      const presRes = await fetch(`${baseUrl}/admin/presence`, {
        headers: { Authorization: `Bearer ${adminAccessToken}` },
      });
      const json = (await presRes.json()) as any;
      const stillOnline = (json.data.onlineUsers as any[]).some((u) => u.id === userId);
      const nowOffline = (json.data.offlineUsers as any[]).some((u) => u.id === userId);
      assert(!stillOnline && nowOffline, "Stale user must move to offlineUsers");
    });

    await runCase("4. Logout marks user OFFLINE and records LOGOUT event", async () => {
      await fetch(`${baseUrl}/auth/heartbeat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${userAccessToken}` },
      });
      const outRes = await fetch(`${baseUrl}/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: userRefreshToken }),
      });
      assert(outRes.status === 200, `Logout expected 200, got ${outRes.status}`);

      const presRes = await fetch(`${baseUrl}/admin/presence`, {
        headers: { Authorization: `Bearer ${adminAccessToken}` },
      });
      const json = (await presRes.json()) as any;
      const stillOnline = (json.data.onlineUsers as any[]).some((u) => u.id === userId);
      assert(!stillOnline, "Logged-out user must not be online");
      const logoutEvent = (json.data.recentAuthEvents as any[]).find(
        (e) => e.email === userEmail && e.eventType === "LOGOUT"
      );
      assert(Boolean(logoutEvent), "Expected LOGOUT event in recentAuthEvents");
    });

    await runCase("5. Event-driven SSE stream pushes snapshot with presence on domain event", async () => {
      const ticketRes = await fetch(`${baseUrl}/admin/stream-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminAccessToken}` },
      });
      const ticketJson = (await ticketRes.json()) as any;
      const ticket = ticketJson.data.ticket as string;

      const controller = new AbortController();
      const sseRes = await fetch(`${baseUrl}/admin/stream?ticket=${encodeURIComponent(ticket)}`, {
        signal: controller.signal,
      });
      assert(sseRes.status === 200, `SSE expected 200, got ${sseRes.status}`);

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // Read initial snapshot
      const firstChunk = await reader.read();
      buffer += decoder.decode(firstChunk.value || new Uint8Array(), { stream: true });
      assert(buffer.includes("event: snapshot"), "Expected initial snapshot event");
      assert(buffer.includes("\"presence\""), "Expected presence payload in snapshot");

      // Trigger heartbeat domain event and wait for debounced snapshot push
      await prisma.userPresence.updateMany({
        where: { userId: adminId },
        data: { status: "OFFLINE" },
      });
      await fetch(`${baseUrl}/auth/heartbeat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminAccessToken}` },
      });

      const deadline = Date.now() + 3000;
      let sawTrigger = false;
      while (Date.now() < deadline && !sawTrigger) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: true });
        if (buffer.includes("PRESENCE_CHANGED")) {
          sawTrigger = true;
        }
      }
      controller.abort();
      assert(sawTrigger, "Expected event-driven SSE snapshot triggered by PRESENCE_CHANGED");
    });

    await runCase("6. Support ticket creation via /api/notifications/support-tickets triggers SUPPORT_TICKET_CHANGED SSE event", async () => {
      const ticketRes = await fetch(`${baseUrl}/admin/stream-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminAccessToken}` },
      });
      const ticketJson = (await ticketRes.json()) as any;
      const ticket = ticketJson.data.ticket as string;

      const controller = new AbortController();
      const sseRes = await fetch(`${baseUrl}/admin/stream?ticket=${encodeURIComponent(ticket)}`, {
        signal: controller.signal,
      });
      assert(sseRes.status === 200, `SSE expected 200, got ${sseRes.status}`);

      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // Consume initial snapshot
      const firstChunk = await reader.read();
      buffer += decoder.decode(firstChunk.value || new Uint8Array(), { stream: true });
      assert(buffer.includes("event: snapshot"), "Expected initial snapshot event");

      // Re-issue a fresh heartbeat or use existing userAccessToken to create a support ticket
      const createRes = await fetch(`${baseUrl}/notifications/support-tickets`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userAccessToken}`,
        },
        body: JSON.stringify({
          subject: "Presence Audit Support Ticket",
          category: "TECHNICAL",
          priority: "MEDIUM",
          message: "Testing support ticket SSE domain event propagation.",
        }),
      });
      assert(createRes.status === 201, `Support ticket expected 201, got ${createRes.status}`);

      const deadline = Date.now() + 3000;
      let sawSupportEvent = false;
      while (Date.now() < deadline && !sawSupportEvent) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value || new Uint8Array(), { stream: true });
        if (buffer.includes("SUPPORT_TICKET_CHANGED")) {
          sawSupportEvent = true;
        }
      }
      controller.abort();
      assert(sawSupportEvent, "Expected SSE snapshot triggered by SUPPORT_TICKET_CHANGED");
    });
  } finally {
    if (userId) {
      await prisma.supportTicket.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    if (adminId) await prisma.user.delete({ where: { id: adminId } }).catch(() => {});
    await prisma.$disconnect();
    server.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runPresenceAndSseTests();
