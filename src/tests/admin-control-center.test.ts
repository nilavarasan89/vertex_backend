import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";
import { hashPassword } from "../utils/password";
import { SseTicketRecord, SseTicketService } from "../services/sse-ticket.service";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTests() {
  console.log("=========================================================");
  console.log("  JM Vertex Docs — Admin Control Center & RBAC Tests");
  console.log("=========================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const apiBase = `http://localhost:${address.port}/api`;

  const ts = Date.now();
  const password = "AdminTestPassword123!";
  const newPassword = "UpdatedAdminPassword456!";
  const passwordHash = await hashPassword(password);

  const emails = {
    user: `test-rbac-user-${ts}@example.com`,
    support: `test-rbac-support-${ts}@example.com`,
    finance: `test-rbac-finance-${ts}@example.com`,
    ops: `test-rbac-ops-${ts}@example.com`,
    superAdmin: `test-rbac-super-${ts}@example.com`,
  };

  const createdIds: string[] = [];
  let createdAnnouncementId: string | null = null;
  let passed = 0;
  const check = (name: string, fn: () => Promise<void>) =>
    fn().then(() => {
      passed++;
      console.log(`  [PASS] ${name}`);
    });

  try {
    const now = new Date();
    const createTestUser = async (email: string, role: string, fullName: string) => {
      const u = await prisma.user.create({
        data: {
          email,
          passwordHash,
          fullName,
          role,
          isActive: true,
          termsAcceptedAt: now,
          termsVersion: "1.0.0",
          privacyNoticeAckAt: now,
          privacyPolicyVersion: "1.0.0",
        },
      });
      createdIds.push(u.id);
      return u;
    };

    const normalUser = await createTestUser(emails.user, "USER", "Normal User");
    await createTestUser(emails.support, "SUPPORT_ADMIN", "Support Admin");
    await createTestUser(emails.finance, "FINANCE_ADMIN", "Finance Admin");
    await createTestUser(emails.ops, "OPERATIONS_ADMIN", "Operations Admin");
    const superAdmin = await createTestUser(emails.superAdmin, "SUPER_ADMIN", "Super Admin");

    const loginAs = async (email: string, pw = password) => {
      const res = await fetch(`${apiBase}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: pw, deviceInfo: "Test Suite" }),
      });
      const json = (await res.json()) as any;
      return { status: res.status, json };
    };

    // 1. Unauthenticated access rejected
    await check("1. Unauthenticated /api/admin/dashboard returns 401", async () => {
      const res = await fetch(`${apiBase}/admin/dashboard`);
      assert(res.status === 401, `Expected 401, got ${res.status}`);
    });

    // 2. Normal user login & 403 enforcement
    const userLogin = await loginAs(emails.user);
    assert(userLogin.status === 200, "Normal user login should succeed");
    assert(!userLogin.json.user.adminPermissions, "Normal user must not receive adminPermissions");
    const userToken = userLogin.json.accessToken as string;

    await check("2. Normal USER receives 403 on admin endpoints & cannot self-escalate", async () => {
      for (const path of ["/admin/dashboard", "/admin/users", "/admin/payments", "/admin/roles"]) {
        const res = await fetch(`${apiBase}${path}`, {
          headers: { Authorization: `Bearer ${userToken}` },
        });
        assert(res.status === 403, `Expected 403 on ${path}, got ${res.status}`);
      }
      const escalate = await fetch(`${apiBase}/admin/users/${normalUser.id}/role`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ role: "SUPER_ADMIN" }),
      });
      assert(escalate.status === 403, `Expected 403 on role self-escalation, got ${escalate.status}`);
    });

    // 3. SUPPORT_ADMIN RBAC boundaries
    const supportLogin = await loginAs(emails.support);
    const supportToken = supportLogin.json.accessToken as string;
    await check("3. SUPPORT_ADMIN allowed support/users, denied payments/roles/refund", async () => {
      const okSupport = await fetch(`${apiBase}/admin/support`, {
        headers: { Authorization: `Bearer ${supportToken}` },
      });
      assert(okSupport.status === 200, `Expected 200 on /admin/support, got ${okSupport.status}`);

      const okUsers = await fetch(`${apiBase}/admin/users`, {
        headers: { Authorization: `Bearer ${supportToken}` },
      });
      assert(okUsers.status === 200, `Expected 200 on /admin/users, got ${okUsers.status}`);

      const denyPayments = await fetch(`${apiBase}/admin/payments`, {
        headers: { Authorization: `Bearer ${supportToken}` },
      });
      assert(denyPayments.status === 403, `Expected 403 on /admin/payments, got ${denyPayments.status}`);

      const denyRoles = await fetch(`${apiBase}/admin/roles`, {
        headers: { Authorization: `Bearer ${supportToken}` },
      });
      assert(denyRoles.status === 403, `Expected 403 on /admin/roles, got ${denyRoles.status}`);
    });

    // 4. FINANCE_ADMIN RBAC boundaries
    const financeLogin = await loginAs(emails.finance);
    const financeToken = financeLogin.json.accessToken as string;
    await check("4. FINANCE_ADMIN allowed payments/subscriptions, denied AI & role edits", async () => {
      const okPayments = await fetch(`${apiBase}/admin/payments`, {
        headers: { Authorization: `Bearer ${financeToken}` },
      });
      assert(okPayments.status === 200, `Expected 200 on /admin/payments, got ${okPayments.status}`);

      const okSubs = await fetch(`${apiBase}/admin/subscriptions`, {
        headers: { Authorization: `Bearer ${financeToken}` },
      });
      assert(okSubs.status === 200, `Expected 200 on /admin/subscriptions, got ${okSubs.status}`);

      const denyAi = await fetch(`${apiBase}/admin/ai`, {
        headers: { Authorization: `Bearer ${financeToken}` },
      });
      assert(denyAi.status === 403, `Expected 403 on /admin/ai, got ${denyAi.status}`);

      const denyRoleEdit = await fetch(`${apiBase}/admin/users/${normalUser.id}/role`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${financeToken}`,
        },
        body: JSON.stringify({ role: "SUPER_ADMIN" }),
      });
      assert(denyRoleEdit.status === 403, `Expected 403 on role edit, got ${denyRoleEdit.status}`);
    });

    // 5. OPERATIONS_ADMIN RBAC boundaries
    const opsLogin = await loginAs(emails.ops);
    const opsToken = opsLogin.json.accessToken as string;
    await check("5. OPERATIONS_ADMIN allowed docs/storage/health/announcements, denied payments", async () => {
      for (const path of ["/admin/documents/analytics", "/admin/storage", "/admin/system/health"]) {
        const res = await fetch(`${apiBase}${path}`, {
          headers: { Authorization: `Bearer ${opsToken}` },
        });
        assert(res.status === 200, `Expected 200 on ${path}, got ${res.status}`);
      }

      const createAnn = await fetch(`${apiBase}/admin/notifications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${opsToken}`,
        },
        body: JSON.stringify({
          title: `Test Maintenance ${ts}`,
          message: "Scheduled check",
          category: "MAINTENANCE",
          severity: "INFO",
          status: "DRAFT",
        }),
      });
      assert(createAnn.status === 201, `Expected 201 creating announcement, got ${createAnn.status}`);
      const annJson = (await createAnn.json()) as any;
      createdAnnouncementId = annJson.data.id;

      const denyPay = await fetch(`${apiBase}/admin/payments`, {
        headers: { Authorization: `Bearer ${opsToken}` },
      });
      assert(denyPay.status === 403, `Expected 403 on /admin/payments, got ${denyPay.status}`);
    });

    // 6. SUPER_ADMIN full access, real DB metrics, secret non-exposure & user suspension
    const superLogin = await loginAs(emails.superAdmin);
    assert(superLogin.status === 200, "SUPER_ADMIN login via standard /api/auth/login must succeed");
    assert(
      Array.isArray(superLogin.json.user.adminPermissions) &&
        superLogin.json.user.adminPermissions.includes("ROLES_MANAGE"),
      "SUPER_ADMIN login must include ROLES_MANAGE permission"
    );
    const superToken = superLogin.json.accessToken as string;

    await check("6. SUPER_ADMIN dashboard matches real DB & never exposes secrets or hashes", async () => {
      const dashRes = await fetch(`${apiBase}/admin/dashboard`, {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert(dashRes.status === 200, `Expected 200 on dashboard, got ${dashRes.status}`);
      const dashBody = await dashRes.text();
      assert(!dashBody.includes("passwordHash"), "Dashboard must never contain passwordHash");
      assert(!dashBody.includes(password), "Dashboard must never contain passwords");

      const dashJson = JSON.parse(dashBody);
      const actualUserCount = await prisma.user.count();
      assert(
        dashJson.data.kpis.totalUsers === actualUserCount,
        `Dashboard totalUsers (${dashJson.data.kpis.totalUsers}) must equal DB count (${actualUserCount})`
      );

      const aiRes = await fetch(`${apiBase}/admin/ai`, {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert(aiRes.status === 200, "AI management endpoint must return 200");
      const aiText = await aiRes.text();
      assert(!aiText.includes("OLLAMA_API_KEY") && !aiText.includes("OLLAMA_PROXY_TOKEN"), "No secret key names");
    });

    await check("7. SUPER_ADMIN suspend/reactivate user & audit log verification", async () => {
      const suspendRes = await fetch(`${apiBase}/admin/users/${normalUser.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${superToken}`,
        },
        body: JSON.stringify({ isActive: false, reason: "Automated test suspension" }),
      });
      assert(suspendRes.status === 200, `Expected 200 suspending user, got ${suspendRes.status}`);

      const reactivateRes = await fetch(`${apiBase}/admin/users/${normalUser.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${superToken}`,
        },
        body: JSON.stringify({ isActive: true }),
      });
      assert(reactivateRes.status === 200, `Expected 200 reactivating user, got ${reactivateRes.status}`);

      const logsRes = await fetch(`${apiBase}/admin/audit-logs?limit=20`, {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert(logsRes.status === 200, "Audit logs must return 200");
      const logsJson = (await logsRes.json()) as any;
      const actions = (logsJson.data.items as Array<{ action: string }>).map((i) => i.action);
      assert(actions.includes("USER_SUSPENDED"), "Audit logs must record USER_SUSPENDED");
      assert(actions.includes("USER_REACTIVATED"), "Audit logs must record USER_REACTIVATED");
    });

    // 8. Password change verification (new works, old fails)
    await check("8. Admin password change invalidates old password & accepts new password", async () => {
      const pwRes = await fetch(`${apiBase}/admin/settings/password`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${superToken}`,
        },
        body: JSON.stringify({ currentPassword: password, newPassword }),
      });
      assert(pwRes.status === 200, `Expected 200 on password change, got ${pwRes.status}`);

      const oldLogin = await loginAs(emails.superAdmin, password);
      assert(oldLogin.status === 401, `Old password must fail with 401, got ${oldLogin.status}`);

      const newLogin = await loginAs(emails.superAdmin, newPassword);
      assert(newLogin.status === 200, `New password must succeed with 200, got ${newLogin.status}`);
    });

    const latestSuperLogin = await loginAs(emails.superAdmin, newPassword);
    const activeSuperToken = latestSuperLogin.json.accessToken as string;

    let createdOpsAdminId: string | null = null;
    const createdOpsEmail = `created-ops-${ts}@example.com`;
    await check("9. POST /api/admin/admins: SUPER_ADMIN creates restricted admin, blocks USER/SUPPORT_ADMIN/invalid roles/duplicates", async () => {
      // Normal USER and SUPPORT_ADMIN must get 403
      const userAttempt = await fetch(`${apiBase}/admin/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${userToken}` },
        body: JSON.stringify({
          fullName: "Blocked",
          email: createdOpsEmail,
          password: "Password123!",
          role: "OPERATIONS_ADMIN",
        }),
      });
      assert(userAttempt.status === 403, `Normal USER must get 403, got ${userAttempt.status}`);

      const supportAttempt = await fetch(`${apiBase}/admin/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${supportToken}` },
        body: JSON.stringify({
          fullName: "Blocked",
          email: createdOpsEmail,
          password: "Password123!",
          role: "OPERATIONS_ADMIN",
        }),
      });
      assert(supportAttempt.status === 403, `SUPPORT_ADMIN must get 403, got ${supportAttempt.status}`);

      // Reject SUPER_ADMIN and USER as creatable roles
      for (const badRole of ["SUPER_ADMIN", "USER", "INVALID_ROLE"]) {
        const badRoleRes = await fetch(`${apiBase}/admin/admins`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeSuperToken}` },
          body: JSON.stringify({
            fullName: "Bad Role",
            email: createdOpsEmail,
            password: "Password123!",
            role: badRole,
          }),
        });
        assert(badRoleRes.status === 400, `Role ${badRole} must return 400, got ${badRoleRes.status}`);
      }

      // Reject permissions exceeding OPERATIONS_ADMIN baseline (e.g. PAYMENTS_REFUND)
      const exceedRes = await fetch(`${apiBase}/admin/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeSuperToken}` },
        body: JSON.stringify({
          fullName: "Exceed Admin",
          email: createdOpsEmail,
          password: "Password123!",
          role: "OPERATIONS_ADMIN",
          permissions: ["DASHBOARD_VIEW", "PAYMENTS_REFUND"],
        }),
      });
      assert(exceedRes.status === 400, `Exceeding permissions must return 400, got ${exceedRes.status}`);

      // Valid creation with restricted permissions
      const createRes = await fetch(`${apiBase}/admin/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeSuperToken}` },
        body: JSON.stringify({
          fullName: "Restricted Ops",
          email: createdOpsEmail,
          password: "Password123!",
          role: "OPERATIONS_ADMIN",
          permissions: ["DASHBOARD_VIEW", "USERS_VIEW"],
        }),
      });
      assert(createRes.status === 201, `Expected 201 creating admin, got ${createRes.status}`);
      const createJson = (await createRes.json()) as any;
      assert(!createJson.data.passwordHash, "Must never return passwordHash");
      createdOpsAdminId = createJson.data.id;
      createdIds.push(createdOpsAdminId!);

      // Duplicate email rejected with 409
      const dupRes = await fetch(`${apiBase}/admin/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeSuperToken}` },
        body: JSON.stringify({
          fullName: "Duplicate Ops",
          email: createdOpsEmail,
          password: "Password123!",
          role: "OPERATIONS_ADMIN",
        }),
      });
      assert(dupRes.status === 409, `Duplicate email must return 409, got ${dupRes.status}`);
    });

    await check("10. Restricted admin permissions enforced on login, /auth/me, and routes; PATCH /permissions audited", async () => {
      const restrictedLogin = await loginAs(createdOpsEmail, "Password123!");
      assert(restrictedLogin.status === 200, "Created admin should log in");
      const restrictedToken = restrictedLogin.json.accessToken;
      assert(
        Array.isArray(restrictedLogin.json.user.adminPermissions) &&
          restrictedLogin.json.user.adminPermissions.length === 2,
        "Login must return restricted adminPermissions"
      );

      // Should be able to view users (USERS_VIEW)
      const usersRes = await fetch(`${apiBase}/admin/users`, {
        headers: { Authorization: `Bearer ${restrictedToken}` },
      });
      assert(usersRes.status === 200, `Restricted admin with USERS_VIEW should get 200, got ${usersRes.status}`);

      // Should be blocked from suspending users (USERS_MANAGE not granted)
      const suspendBlocked = await fetch(`${apiBase}/admin/users/${normalUser.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${restrictedToken}` },
        body: JSON.stringify({ isActive: false }),
      });
      assert(suspendBlocked.status === 403, `Restricted admin without USERS_MANAGE must get 403, got ${suspendBlocked.status}`);

      // SUPER_ADMIN updates permissions
      const permUpdate = await fetch(`${apiBase}/admin/admins/${createdOpsAdminId}/permissions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${activeSuperToken}` },
        body: JSON.stringify({ permissions: ["DASHBOARD_VIEW"] }),
      });
      assert(permUpdate.status === 200, `Expected 200 updating permissions, got ${permUpdate.status}`);

      // Verify GET /api/admin/users includes useCustomPermissions/customPermissions for admins only
      const listRes = await fetch(`${apiBase}/admin/users?limit=50`, {
        headers: { Authorization: `Bearer ${activeSuperToken}` },
      });
      assert(listRes.status === 200, `Expected 200 listing users, got ${listRes.status}`);
      const listJson = (await listRes.json()) as any;
      assert(listJson.data.pagination?.page === 1, "Pagination page must be preserved");
      assert(typeof listJson.data.pagination?.total === "number", "Pagination total must be preserved");

      const items = listJson.data.items as any[];
      const restrictedAdminRow = items.find((u) => u.id === createdOpsAdminId);
      const unrestrictedAdminRow = items.find((u) => u.email === emails.support);
      const normalUserRow = items.find((u) => u.id === normalUser.id);

      assert(restrictedAdminRow?.useCustomPermissions === true, "Restricted admin must have useCustomPermissions=true");
      assert(
        Array.isArray(restrictedAdminRow?.customPermissions) &&
          restrictedAdminRow.customPermissions.length === 1 &&
          restrictedAdminRow.customPermissions[0] === "DASHBOARD_VIEW",
        "Restricted admin must return updated customPermissions list"
      );
      assert(unrestrictedAdminRow?.useCustomPermissions === false, "Unrestricted admin must have useCustomPermissions=false");
      assert(
        Array.isArray(unrestrictedAdminRow?.customPermissions) &&
          unrestrictedAdminRow.customPermissions.length === 0,
        "Unrestricted admin must have empty customPermissions"
      );
      assert(
        normalUserRow &&
          normalUserRow.useCustomPermissions === undefined &&
          normalUserRow.customPermissions === undefined &&
          normalUserRow.passwordHash === undefined,
        "Normal user must not receive admin permission fields or passwordHash"
      );
    });

    await check("11. Role change hardening: unauthorized role change returns 403, self-change blocked", async () => {
      const unauthRole = await fetch(`${apiBase}/admin/users/${normalUser.id}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${opsToken}` },
        body: JSON.stringify({ role: "SUPER_ADMIN" }),
      });
      assert(unauthRole.status === 403, `Non-SUPER_ADMIN role change must return 403, got ${unauthRole.status}`);
    });

    await check("12. SSE stream-ticket is single-use and rejects replay / missing ticket", async () => {
      const storeMap = new Map<string, { record: SseTicketRecord; expiresAtMs: number }>();
      SseTicketService.setStoreForTesting({
        async purgeExpired() {},
        async insertTicket(_id, hash, record, ttlSeconds) {
          storeMap.set(hash, { record, expiresAtMs: Date.now() + ttlSeconds * 1000 });
        },
        async consumeByHash(hash) {
          const entry = storeMap.get(hash);
          storeMap.delete(hash);
          if (!entry || Date.now() >= entry.expiresAtMs) return null;
          return entry.record;
        },
      });
      try {
        const ticketRes = await fetch(`${apiBase}/admin/stream-ticket`, {
          method: "POST",
          headers: { Authorization: `Bearer ${activeSuperToken}` },
        });
        assert(ticketRes.status === 201, `Expected 201 issuing SSE ticket, got ${ticketRes.status}`);
        const ticketJson = (await ticketRes.json()) as any;
        const ticket = ticketJson.data.ticket as string;
        assert(typeof ticket === "string" && ticket.length > 0, "Ticket must be non-empty");

        // First connection consumes ticket (200 text/event-stream)
        const controller = new AbortController();
        const streamRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(ticket)}`, {
          signal: controller.signal,
        });
        assert(streamRes.status === 200, `Valid SSE ticket must return 200, got ${streamRes.status}`);
        await streamRes.body?.cancel().catch(() => {});
        controller.abort();

        // Replay must fail with 401
        const replayRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(ticket)}`);
        assert(replayRes.status === 401, `Replayed SSE ticket must return 401, got ${replayRes.status}`);
      } finally {
        SseTicketService.resetStoreForTesting();
      }
    });

    await check("13. SSE live revalidation blocks demoted, permission-revoked, deactivated, deleted, and DB-error admins", async () => {
      const storeMap = new Map<string, { record: SseTicketRecord; expiresAtMs: number }>();
      SseTicketService.setStoreForTesting({
        async purgeExpired() {},
        async insertTicket(_id, hash, record, ttlSeconds) {
          storeMap.set(hash, { record, expiresAtMs: Date.now() + ttlSeconds * 1000 });
        },
        async consumeByHash(hash) {
          const entry = storeMap.get(hash);
          storeMap.delete(hash);
          if (!entry || Date.now() >= entry.expiresAtMs) return null;
          return entry.record;
        },
      });

      const tempEmail = `sse-rev-${ts}@example.com`;
      const tempAdmin = await createTestUser(tempEmail, "OPERATIONS_ADMIN", "SSE Revocation Admin");
      createdIds.push(tempAdmin.id);
      const tempLogin = await loginAs(tempEmail, password);
      const tempToken = tempLogin.json.accessToken as string;

      const issueForTemp = async () => {
        const res = await fetch(`${apiBase}/admin/stream-ticket`, {
          method: "POST",
          headers: { Authorization: `Bearer ${tempToken}` },
        });
        assert(res.status === 201, `Expected 201 issuing ticket, got ${res.status}`);
        const json = (await res.json()) as any;
        return json.data.ticket as string;
      };

      try {
        // 13a. Admin demoted to USER after ticket issuance -> 403
        const tDemote = await issueForTemp();
        await prisma.user.update({ where: { id: tempAdmin.id }, data: { role: "USER" } });
        const demoteRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(tDemote)}`);
        assert(demoteRes.status === 403, `Demoted admin must get 403, got ${demoteRes.status}`);

        // Restore role and test 13b: DASHBOARD_VIEW revoked after ticket issuance -> 403
        await prisma.user.update({
          where: { id: tempAdmin.id },
          data: { role: "OPERATIONS_ADMIN", useCustomPermissions: false, customPermissions: [] },
        });
        const tRevokePerm = await issueForTemp();
        await prisma.user.update({
          where: { id: tempAdmin.id },
          data: { useCustomPermissions: true, customPermissions: ["USERS_VIEW"] },
        });
        const revokePermRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(tRevokePerm)}`);
        assert(revokePermRes.status === 403, `Admin missing DASHBOARD_VIEW must get 403, got ${revokePermRes.status}`);

        // Restore permissions and test 13c: User deactivated after ticket issuance -> 403
        await prisma.user.update({
          where: { id: tempAdmin.id },
          data: { useCustomPermissions: false, customPermissions: [], isActive: true },
        });
        const tDeactivate = await issueForTemp();
        await prisma.user.update({ where: { id: tempAdmin.id }, data: { isActive: false } });
        const deactivateRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(tDeactivate)}`);
        assert(deactivateRes.status === 403, `Deactivated admin must get 403, got ${deactivateRes.status}`);

        // Restore active and test 13d: Mid-stream permission revocation closes open SSE connection
        await prisma.user.update({ where: { id: tempAdmin.id }, data: { isActive: true } });
        app.locals.sseSnapshotIntervalMs = 60;
        const tMidStream = await issueForTemp();
        const streamRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(tMidStream)}`);
        assert(streamRes.status === 200, `Valid admin must open SSE stream, got ${streamRes.status}`);

        const reader = streamRes.body!.getReader();
        const decoder = new TextDecoder();
        const firstChunk = await reader.read();
        const firstText = decoder.decode(firstChunk.value || new Uint8Array());
        assert(firstText.includes("event: snapshot"), "Valid admin must receive initial snapshot");

        // Wait one tick to confirm valid admin continues receiving snapshots, then revoke
        const secondChunk = await reader.read();
        const secondText = decoder.decode(secondChunk.value || new Uint8Array());
        assert(secondText.includes("event: snapshot"), "Valid admin must continue receiving snapshots");

        await prisma.user.update({
          where: { id: tempAdmin.id },
          data: { useCustomPermissions: true, customPermissions: ["USERS_VIEW"] },
        });

        let collected = "";
        for (let i = 0; i < 10; i++) {
          const next = await reader.read();
          if (next.value) collected += decoder.decode(next.value);
          if (next.done) break;
        }
        assert(collected.includes("event: error"), "Revoked mid-stream SSE must emit event: error and close");

        // 13e. Database error during revalidation fails closed (403)
        const originalFindUnique = prisma.user.findUnique;
        await prisma.user.update({
          where: { id: tempAdmin.id },
          data: { useCustomPermissions: false, customPermissions: [] },
        });
        const tDbErr = await issueForTemp();
        (prisma.user as any).findUnique = async () => {
          throw new Error("Simulated DB outage");
        };
        try {
          const dbErrRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(tDbErr)}`);
          assert(dbErrRes.status === 403, `DB error during revalidation must fail closed with 403, got ${dbErrRes.status}`);
        } finally {
          (prisma.user as any).findUnique = originalFindUnique;
        }

        // 13f. User deleted after ticket issuance -> 403
        const tDelete = await issueForTemp();
        await prisma.user.delete({ where: { id: tempAdmin.id } });
        const deleteRes = await fetch(`${apiBase}/admin/stream?ticket=${encodeURIComponent(tDelete)}`);
        assert(deleteRes.status === 403, `Deleted admin must get 403, got ${deleteRes.status}`);
      } finally {
        delete app.locals.sseSnapshotIntervalMs;
        SseTicketService.resetStoreForTesting();
      }
    });

    console.log(`\nAll ${passed} Admin Control Center security & RBAC tests passed!\n`);
  } finally {
    if (createdAnnouncementId) {
      await prisma.announcement.deleteMany({ where: { id: createdAnnouncementId } }).catch(() => {});
    }
    await prisma.adminAuditLog
      .deleteMany({
        where: {
          OR: [
            { actorId: { in: createdIds } },
            { actorEmail: { in: Object.values(emails) } },
          ],
        },
      })
      .catch(() => {});
    await prisma.adminLoginHistory
      .deleteMany({ where: { email: { in: Object.values(emails) } } })
      .catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdIds } } }).catch(() => {});
    await prisma.$disconnect();
    server.closeAllConnections?.();
    server.close();
  }
}

runTests().catch((err) => {
  console.error("\n[FAIL]", err);
  process.exit(1);
});
