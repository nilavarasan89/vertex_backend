import http from "http";
import { app } from "../app";
import { prisma } from "../lib/prisma";

interface TestResult {
  name: string;
  passed: boolean;
  error?: string;
}

const results: TestResult[] = [];

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

async function runTestSuite() {
  console.log("=================================================");
  console.log("  Vertex Docs Mobile — Phase 7 Account Management");
  console.log("=================================================\n");

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://localhost:${address.port}/api`;

  const userEmail = `phase7-owner-${Date.now()}@example.com`;
  const inviteeEmail = `phase7-member-${Date.now()}@example.com`;
  const password = "InitialPassword123!";
  const newPassword = "NewSecretPassword456!";

  let accessToken = "";
  let refreshToken = "";
  let inviteeAccessToken = "";
  let createdTeamId = "";
  let createdInvitationId = "";
  let savedSignatureId = "";
  let createdWorkflowId = "";

  try {
    // -------------------------------------------------------------
    // Test 1: User Registration & Login with Device Info
    // -------------------------------------------------------------
    try {
      const regRes = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmail,
          password,
          fullName: "Alex Rivera",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      assert(regRes.status === 201, `Expected 201, got ${regRes.status}`);

      const loginRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmail,
          password,
          deviceInfo: "OnePlus Nord CE4 / OxygenOS 14",
          ipAddress: "192.168.1.100",
        }),
      });
      assert(loginRes.status === 200, `Expected 200, got ${loginRes.status}`);
      const loginData = (await loginRes.json()) as any;
      accessToken = loginData.accessToken;
      refreshToken = loginData.refreshToken;
      assert(Boolean(accessToken), "Access token missing");

      // Register Invitee
      const inviteeReg = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: inviteeEmail,
          password,
          fullName: "Jordan Lee",
          termsAccepted: true,
          privacyNoticeAcknowledged: true,
        }),
      });
      assert(inviteeReg.status === 201, `Invitee reg failed: ${inviteeReg.status}`);
      const inviteeData = (await inviteeReg.json()) as any;
      inviteeAccessToken = inviteeData.accessToken;

      results.push({ name: "1. Registration & Device-Aware Login", passed: true });
    } catch (err: any) {
      results.push({ name: "1. Registration & Device-Aware Login", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 2: Profile Retrieval & Preference Update
    // -------------------------------------------------------------
    try {
      const getProf = await fetch(`${baseUrl}/profile`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(getProf.status === 200, `Expected 200, got ${getProf.status}`);
      const profData = (await getProf.json()) as any;
      assert(profData.data.email === userEmail, "Email mismatch in profile");
      assert(profData.data.fullName === "Alex Rivera", "Name mismatch");

      const updateProf = await fetch(`${baseUrl}/profile`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          fullName: "Alexander Rivera, Ph.D.",
          preferences: {
            theme: "dark",
            notifications: { push: true, email: true },
            autoSync: true,
          },
        }),
      });
      assert(updateProf.status === 200, `Update profile failed: ${updateProf.status}`);
      const updatedData = (await updateProf.json()) as any;
      assert(updatedData.data.fullName === "Alexander Rivera, Ph.D.", "Updated name mismatch");
      assert(updatedData.data.preferences.theme === "dark", "Updated preferences mismatch");

      results.push({ name: "2. Profile Inspection & Preferences Update", passed: true });
    } catch (err: any) {
      results.push({ name: "2. Profile Inspection & Preferences Update", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 3: Avatar Upload & Storage Update
    // -------------------------------------------------------------
    try {
      const dummyAvatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const avatarRes = await fetch(`${baseUrl}/profile/avatar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ avatarUrl: dummyAvatar }),
      });
      assert(avatarRes.status === 200, `Avatar upload failed: ${avatarRes.status}`);
      const avatarData = (await avatarRes.json()) as any;
      assert(Boolean(avatarData.avatarUrl), "avatarUrl returned is empty");

      results.push({ name: "3. Avatar Upload & Profile Image Binding", passed: true });
    } catch (err: any) {
      results.push({ name: "3. Avatar Upload & Profile Image Binding", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 4: Password Change with Verification
    // -------------------------------------------------------------
    try {
      // Wrong old password should fail
      const failRes = await fetch(`${baseUrl}/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          oldPassword: "WrongPassword!",
          newPassword,
        }),
      });
      assert(failRes.status === 400, `Expected 400 for wrong password, got ${failRes.status}`);

      // Correct old password should succeed
      const passRes = await fetch(`${baseUrl}/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          oldPassword: password,
          newPassword,
        }),
      });
      assert(passRes.status === 200, `Password change failed: ${passRes.status}`);

      results.push({ name: "4. Password Change Old Password Verification", passed: true });
    } catch (err: any) {
      results.push({ name: "4. Password Change Old Password Verification", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 5: Session Management & Single Session Revocation
    // -------------------------------------------------------------
    try {
      const sessRes = await fetch(`${baseUrl}/auth/sessions`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "x-refresh-token": refreshToken,
        },
      });
      assert(sessRes.status === 200, `Get sessions failed: ${sessRes.status}`);
      const sessData = (await sessRes.json()) as any;
      assert(Array.isArray(sessData.sessions), "Sessions is not an array");
      assert(sessData.sessions.length >= 1, "At least 1 active session expected");
      assert(sessData.sessions[0].deviceInfo.includes("OnePlus"), "Device info missing");

      // Add second session then revoke it
      const secondLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: userEmail,
          password: newPassword,
          deviceInfo: "Chrome on macOS",
          ipAddress: "10.0.0.5",
        }),
      });
      assert(secondLogin.status === 200, "Second login failed");

      const sessRes2 = await fetch(`${baseUrl}/auth/sessions`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const sessData2 = (await sessRes2.json()) as any;
      assert(sessData2.sessions.length >= 2, "Expected 2+ sessions");

      // Revoke the older session
      const targetSessionId = sessData2.sessions[1].id;
      const revokeRes = await fetch(`${baseUrl}/auth/sessions/${targetSessionId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(revokeRes.status === 200, `Revoke session failed: ${revokeRes.status}`);

      results.push({ name: "5. Active Sessions Listing & Granular Revocation", passed: true });
    } catch (err: any) {
      results.push({ name: "5. Active Sessions Listing & Granular Revocation", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 6: Team Creation & Role Assignment
    // -------------------------------------------------------------
    try {
      const teamRes = await fetch(`${baseUrl}/teams`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          name: "Vertex Research Lab",
          description: "Core PDF Engineering & AI Team",
        }),
      });
      assert(teamRes.status === 201, `Team creation failed: ${teamRes.status}`);
      const teamData = (await teamRes.json()) as any;
      createdTeamId = teamData.data.id;
      assert(Boolean(createdTeamId), "Team id missing");

      const getTeams = await fetch(`${baseUrl}/teams`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(getTeams.status === 200, "Get teams failed");
      const userTeams = (await getTeams.json()) as any;
      assert(userTeams.data.length >= 1, "Expected at least 1 team");
      assert(userTeams.data[0].myRole === "OWNER", "Creator must be OWNER");

      results.push({ name: "6. Team Creation & Autonomous OWNER Assignment", passed: true });
    } catch (err: any) {
      results.push({ name: "6. Team Creation & Autonomous OWNER Assignment", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 7: Team Invitation Lifecycle (Invite -> List -> Accept)
    // -------------------------------------------------------------
    try {
      const inviteRes = await fetch(`${baseUrl}/teams/${createdTeamId}/invitations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          email: inviteeEmail,
          role: "EDITOR",
        }),
      });
      assert(inviteRes.status === 200, `Invite failed: ${inviteRes.status}`);

      // Invitee checks their pending invitations
      const pendingRes = await fetch(`${baseUrl}/teams/invitations/pending`, {
        headers: { Authorization: `Bearer ${inviteeAccessToken}` },
      });
      assert(pendingRes.status === 200, `Get pending failed: ${pendingRes.status}`);
      const pendingData = (await pendingRes.json()) as any;
      assert(pendingData.data.length >= 1, "No pending invitations found for invitee");
      createdInvitationId = pendingData.data[0].id;
      assert(pendingData.data[0].teamName === "Vertex Research Lab", "Team name mismatch");

      // Invitee accepts invitation
      const acceptRes = await fetch(`${baseUrl}/teams/invitations/${createdInvitationId}/respond`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${inviteeAccessToken}`,
        },
        body: JSON.stringify({ accept: true }),
      });
      assert(acceptRes.status === 200, `Accept invitation failed: ${acceptRes.status}`);

      // Verify invitee is now a team member
      const checkTeam = await fetch(`${baseUrl}/teams/${createdTeamId}`, {
        headers: { Authorization: `Bearer ${inviteeAccessToken}` },
      });
      assert(checkTeam.status === 200, "Invitee cannot access team after accepting");
      const teamDetails = (await checkTeam.json()) as any;
      assert(teamDetails.data.myRole === "EDITOR", "Invitee role should be EDITOR");
      assert(teamDetails.data.members.length === 2, "Team should have 2 members");

      results.push({ name: "7. Team Member Invitation & Acceptance Workflow", passed: true });
    } catch (err: any) {
      results.push({ name: "7. Team Member Invitation & Acceptance Workflow", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 8: Member Role Updates & Tenant RBAC
    // -------------------------------------------------------------
    try {
      // Find invitee member userId
      const teamDetailsRes = await fetch(`${baseUrl}/teams/${createdTeamId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const teamDetails = (await teamDetailsRes.json()) as any;
      const inviteeMember = teamDetails.data.members.find((m: any) => m.user.email === inviteeEmail);
      assert(Boolean(inviteeMember), "Invitee not found in members roster");

      // Owner promotes invitee to ADMIN
      const promoteRes = await fetch(`${baseUrl}/teams/${createdTeamId}/members/${inviteeMember.userId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ role: "ADMIN" }),
      });
      assert(promoteRes.status === 200, `Promote failed: ${promoteRes.status}`);

      results.push({ name: "8. Member Role Promotion & Tenant RBAC", passed: true });
    } catch (err: any) {
      results.push({ name: "8. Member Role Promotion & Tenant RBAC", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 9: Saved Signatures CRUD & Default Toggle
    // -------------------------------------------------------------
    try {
      const dummySig = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const sigRes1 = await fetch(`${baseUrl}/signatures`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          title: "Formal Signature",
          signatureType: "DRAWN",
          imageData: dummySig,
          isDefault: true,
        }),
      });
      assert(sigRes1.status === 201, `Create signature 1 failed: ${sigRes1.status}`);
      const sig1 = (await sigRes1.json()) as any;
      savedSignatureId = sig1.data.id;
      assert(sig1.data.isDefault === true, "Signature 1 should be default");

      // Create second signature and set default
      const sigRes2 = await fetch(`${baseUrl}/signatures`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          title: "Initial Stamp",
          signatureType: "IMAGE",
          imageData: dummySig,
          isDefault: true,
        }),
      });
      assert(sigRes2.status === 201, `Create signature 2 failed: ${sigRes2.status}`);

      // Verify sig1 is no longer default
      const sig1Check = await fetch(`${baseUrl}/signatures/${savedSignatureId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const sig1Data = (await sig1Check.json()) as any;
      assert(sig1Data.data.isDefault === false, "Previous signature default must be unset");

      // Delete sig1
      const delSig = await fetch(`${baseUrl}/signatures/${savedSignatureId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(delSig.status === 200, `Delete signature failed: ${delSig.status}`);

      results.push({ name: "9. Saved Signatures CRUD & Mutual Default Exclusion", passed: true });
    } catch (err: any) {
      results.push({ name: "9. Saved Signatures CRUD & Mutual Default Exclusion", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 10: Workflow Creation, Execution & History
    // -------------------------------------------------------------
    try {
      const wfRes = await fetch(`${baseUrl}/workflows`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          name: "Publish Production Document",
          description: "Compresses PDF, adds confidentiality watermark, and notifies team",
          status: "ACTIVE",
          steps: [
            { name: "Optimize Document", type: "COMPRESS_PDF", order: 0, config: { level: "medium" } },
            { name: "Apply Watermark", type: "ADD_WATERMARK", order: 1, config: { text: "CONFIDENTIAL" } },
            { name: "Notify Reviewers", type: "NOTIFY_USER", order: 2, config: { channel: "email" } },
          ],
        }),
      });
      assert(wfRes.status === 201, `Create workflow failed: ${wfRes.status}`);
      const wfData = (await wfRes.json()) as any;
      createdWorkflowId = wfData.data.id;
      assert(wfData.data.steps.length === 3, "Workflow must contain 3 steps");

      // Execute Workflow
      const execRes = await fetch(`${baseUrl}/workflows/${createdWorkflowId}/execute`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ documentId: null }),
      });
      assert(execRes.status === 200, `Execute workflow failed: ${execRes.status}`);
      const execData = (await execRes.json()) as any;
      assert(execData.execution.status === "COMPLETED", "Execution status should be COMPLETED");
      assert(execData.execution.logs.length === 3, "Expected 3 step logs");

      // Fetch Executions History
      const histRes = await fetch(`${baseUrl}/workflows/${createdWorkflowId}/executions`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(histRes.status === 200, `Get executions failed: ${histRes.status}`);
      const histData = (await histRes.json()) as any;
      assert(histData.data.length >= 1, "Expected at least 1 recorded execution");

      results.push({ name: "10. Workflow Automation Creation, Execution & Audit Log", passed: true });
    } catch (err: any) {
      results.push({ name: "10. Workflow Automation Creation, Execution & Audit Log", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 11: Global Logout & Session Invalidation
    // -------------------------------------------------------------
    try {
      const logoutAllRes = await fetch(`${baseUrl}/auth/logout-all`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(logoutAllRes.status === 200, `Logout all failed: ${logoutAllRes.status}`);

      // Verify sessions are now empty
      const sessAfter = await fetch(`${baseUrl}/auth/sessions`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const sessAfterData = (await sessAfter.json()) as any;
      assert(sessAfterData.sessions.length === 0, "No active sessions should remain");

      results.push({ name: "11. Global Logout Across All User Devices", passed: true });
    } catch (err: any) {
      results.push({ name: "11. Global Logout Across All User Devices", passed: false, error: err.message });
    }

    // -------------------------------------------------------------
    // Test 12: Safe Account Deletion & Cascaded Data Cleanup
    // -------------------------------------------------------------
    try {
      const delAcc = await fetch(`${baseUrl}/profile`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      assert(delAcc.status === 200, `Delete account failed: ${delAcc.status}`);

      // Verifying user record is gone
      const checkUser = await prisma.user.findUnique({
        where: { email: userEmail },
      });
      assert(checkUser === null, "User record must be removed permanently");

      results.push({ name: "12. Account Deletion & Permanent Cascaded Cleanup", passed: true });
    } catch (err: any) {
      results.push({ name: "12. Account Deletion & Permanent Cascaded Cleanup", passed: false, error: err.message });
    }

  } finally {
    // Cleanup invitee
    await prisma.user.deleteMany({
      where: { email: { in: [userEmail, inviteeEmail] } },
    });
    server.close();
  }

  // Summary
  console.log("-------------------------------------------------");
  let passedCount = 0;
  for (const r of results) {
    if (r.passed) {
      console.log(`  ✓ ${r.name}`);
      passedCount++;
    } else {
      console.log(`  ✗ ${r.name}`);
      console.log(`    Error: ${r.error}`);
    }
  }
  console.log("-------------------------------------------------");
  console.log(`Results: ${passedCount}/${results.length} tests passed.\n`);

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error("Test suite runtime failure:", err);
  process.exit(1);
});
