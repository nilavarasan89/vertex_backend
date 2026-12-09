import { prisma } from "../lib/prisma";
import { hashPassword } from "../utils/password";
import { AdminAuditService } from "../services/admin-audit.service";

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

/**
 * Secure server-side Super Admin bootstrap procedure.
 * Usage:
 *   npm run bootstrap:super-admin -- --email admin@example.com
 * Or via environment variables:
 *   BOOTSTRAP_ADMIN_EMAIL=admin@example.com npm run bootstrap:super-admin
 *
 * Security rules:
 * - Never hardcodes any password or secret.
 * - Promotes an existing registered user to SUPER_ADMIN without altering their password.
 * - Only creates a new account if BOOTSTRAP_ADMIN_PASSWORD (>= 8 chars) is explicitly provided.
 */
async function main(): Promise<void> {
  const rawEmail = parseArg("--email") || process.env.BOOTSTRAP_ADMIN_EMAIL || "";
  const email = rawEmail.trim().toLowerCase();

  if (!email || !email.includes("@")) {
    console.error("Usage: npm run bootstrap:super-admin -- --email <registered-email>");
    process.exit(1);
  }

  const exact = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true, role: true, isActive: true, passwordHash: true },
  });
  const existing =
    exact ||
    (await prisma.user.findFirst({
      where: { email: { equals: email, mode: "insensitive" } },
      select: { id: true, email: true, role: true, isActive: true, passwordHash: true },
    }));

  if (existing) {
    const previousRole = existing.role;
    const bootstrapPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
    const updateData: { role: string; isActive: boolean; passwordHash?: string; email?: string } = {
      role: "SUPER_ADMIN",
      isActive: true,
    };

    if (!existing.passwordHash) {
      if (bootstrapPassword.length < 8) {
        console.error(
          `[Bootstrap] Account '${existing.email}' has no password hash (e.g. Google-only registration).\n` +
            "Set BOOTSTRAP_ADMIN_PASSWORD (>= 8 characters) in the shell environment when promoting it so password login can succeed."
        );
        await prisma.$disconnect();
        process.exit(1);
      }
      updateData.passwordHash = await hashPassword(bootstrapPassword);
    }

    if (existing.email !== email && !exact) {
      updateData.email = email;
    }

    await prisma.user.update({
      where: { id: existing.id },
      data: updateData,
    });

    await AdminAuditService.log({
      actorId: existing.id,
      actorEmail: existing.email,
      actorRole: "SUPER_ADMIN",
      action: "SUPER_ADMIN_BOOTSTRAPPED",
      targetType: "USER",
      targetId: existing.id,
      result: "SUCCESS",
      metadata: { previousRole, newRole: "SUPER_ADMIN", mode: "PROMOTE_EXISTING" },
    });

    console.log(
      `[Bootstrap] Promoted existing user ${existing.email} (${existing.id}) from ${previousRole} to SUPER_ADMIN.`
    );
    await prisma.$disconnect();
    return;
  }

  const initialPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || "";
  if (initialPassword.length < 8) {
    console.error(
      `[Bootstrap] User '${email}' does not exist yet.\n` +
        "Register the account through the standard JM Vertex Docs sign-up flow first, then re-run this script,\n" +
        "or set BOOTSTRAP_ADMIN_PASSWORD (>= 8 characters) in the shell environment for initial creation."
    );
    await prisma.$disconnect();
    process.exit(1);
  }

  const passwordHash = await hashPassword(initialPassword);
  const fullName = parseArg("--name") || process.env.BOOTSTRAP_ADMIN_NAME || "Super Administrator";
  const now = new Date();

  const created = await prisma.user.create({
    data: {
      email,
      passwordHash,
      fullName,
      role: "SUPER_ADMIN",
      isActive: true,
      termsAcceptedAt: now,
      termsVersion: "1.0.0",
      privacyNoticeAckAt: now,
      privacyPolicyVersion: "1.0.0",
    },
    select: { id: true, email: true, role: true },
  });

  await AdminAuditService.log({
    actorId: created.id,
    actorEmail: created.email,
    actorRole: "SUPER_ADMIN",
    action: "SUPER_ADMIN_BOOTSTRAPPED",
    targetType: "USER",
    targetId: created.id,
    result: "SUCCESS",
    metadata: { newRole: "SUPER_ADMIN", mode: "CREATE_INITIAL" },
  });

  console.log(`[Bootstrap] Created initial SUPER_ADMIN account for ${created.email} (${created.id}).`);
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error("[Bootstrap] Error:", err?.message || err);
  await prisma.$disconnect();
  process.exit(1);
});
