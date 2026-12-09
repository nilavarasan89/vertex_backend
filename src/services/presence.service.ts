import { prisma } from "../lib/prisma";
import { adminEventsBus } from "./admin-events.service";

export const PRESENCE_ONLINE_WINDOW_MS = 90 * 1000; // 90 seconds
const PRESENCE_STALE_DELETE_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface PresenceUserEntry {
  id: string;
  fullName: string | null;
  email: string;
  role: string;
  isActive: boolean;
  status: "ONLINE" | "OFFLINE";
  lastActiveAt: Date | null;
  lastLoginAt: Date | null;
  activeSessionCount: number;
}

export interface PresenceSnapshot {
  serverTime: string;
  onlineWindowSeconds: number;
  onlineCount: number;
  offlineCount: number;
  activeSessionsCount: number;
  onlineUsers: PresenceUserEntry[];
  offlineUsers: PresenceUserEntry[];
  recentAuthEvents: Array<{
    id: string;
    email: string;
    role: string | null;
    eventType: "LOGIN" | "LOGOUT" | "LOGIN_FAILED";
    success: boolean;
    failureReason: string | null;
    createdAt: Date;
  }>;
}

export class PresenceService {
  /**
   * Cleans up expired/stale presence rows without touching active sessions.
   */
  public static async cleanupStalePresence(now = new Date()): Promise<void> {
    try {
      const offlineCutoff = new Date(now.getTime() - PRESENCE_ONLINE_WINDOW_MS);
      const deleteCutoff = new Date(now.getTime() - PRESENCE_STALE_DELETE_MS);

      await prisma.$transaction([
        prisma.userPresence.updateMany({
          where: {
            status: "ONLINE",
            lastSeenAt: { lt: offlineCutoff },
          },
          data: { status: "OFFLINE" },
        }),
        prisma.userPresence.deleteMany({
          where: {
            lastSeenAt: { lt: deleteCutoff },
          },
        }),
      ]);
    } catch {
      // Best-effort cleanup
    }
  }

  /**
   * Records a server-timestamped heartbeat for an authenticated user.
   * Emits a domain event only when transitioning from OFFLINE -> ONLINE.
   */
  public static async recordHeartbeat(userId: string): Promise<{
    online: boolean;
    serverTime: string;
  }> {
    const now = new Date();
    const onlineCutoff = new Date(now.getTime() - PRESENCE_ONLINE_WINDOW_MS);

    const existing = await prisma.userPresence.findUnique({
      where: { userId },
      select: { status: true, lastSeenAt: true },
    });

    const wasOnline = Boolean(
      existing &&
        existing.status === "ONLINE" &&
        existing.lastSeenAt >= onlineCutoff
    );

    await prisma.userPresence.upsert({
      where: { userId },
      create: {
        userId,
        status: "ONLINE",
        lastSeenAt: now,
      },
      update: {
        status: "ONLINE",
        lastSeenAt: now,
      },
    });

    // Keep latest non-revoked session's lastActiveAt fresh (best-effort)
    const latestSession = await prisma.refreshToken.findFirst({
      where: {
        userId,
        revoked: false,
        expiresAt: { gt: now },
      },
      orderBy: { lastActiveAt: "desc" },
      select: { id: true, lastActiveAt: true },
    });

    if (latestSession && now.getTime() - latestSession.lastActiveAt.getTime() > 30_000) {
      await prisma.refreshToken.update({
        where: { id: latestSession.id },
        data: { lastActiveAt: now },
      });
    }

    if (!wasOnline) {
      adminEventsBus.emitDomainEvent("PRESENCE_CHANGED");
    }

    return {
      online: true,
      serverTime: now.toISOString(),
    };
  }

  /**
   * Marks a user OFFLINE immediately when they log out or all sessions are revoked.
   */
  public static async markOffline(userId: string): Promise<void> {
    const now = new Date();
    const updated = await prisma.userPresence.updateMany({
      where: { userId, status: "ONLINE" },
      data: { status: "OFFLINE", lastSeenAt: now },
    });

    if (updated.count > 0) {
      adminEventsBus.emitDomainEvent("PRESENCE_CHANGED");
    }
  }

  /**
   * Computes a live, deduplicated online/offline presence snapshot from PostgreSQL.
   * Never returns password hashes or tokens.
   */
  public static async getPresenceSnapshot(limit = 50): Promise<PresenceSnapshot> {
    const now = new Date();
    await this.cleanupStalePresence(now);

    const onlineCutoff = new Date(now.getTime() - PRESENCE_ONLINE_WINDOW_MS);

    const [totalUsersCount, activePresences, activeSessionGroups, recentLogs] = await Promise.all([
      prisma.user.count(),
      prisma.userPresence.findMany({
        where: {
          status: "ONLINE",
          lastSeenAt: { gte: onlineCutoff },
          user: { isActive: true },
        },
        select: {
          status: true,
          lastSeenAt: true,
          user: {
            select: {
              id: true,
              fullName: true,
              email: true,
              role: true,
              isActive: true,
              lastLoginAt: true,
            },
          },
        },
        orderBy: { lastSeenAt: "desc" },
      }),
      prisma.refreshToken.groupBy({
        by: ["userId"],
        where: {
          revoked: false,
          expiresAt: { gt: now },
        },
        _count: { _all: true },
      }),
      prisma.adminLoginHistory.findMany({
        select: {
          id: true,
          email: true,
          role: true,
          success: true,
          failureReason: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
    ]);

    const sessionCountMap = new Map<string, number>();
    let activeSessionsCount = 0;
    for (const row of activeSessionGroups) {
      sessionCountMap.set(row.userId, row._count._all);
      activeSessionsCount += row._count._all;
    }

    const onlineUsers: PresenceUserEntry[] = [];
    const onlineIds = new Set<string>();

    for (const row of activePresences) {
      const u = row.user;
      const sessionCount = sessionCountMap.get(u.id) || 0;
      if (sessionCount <= 0) continue;

      onlineIds.add(u.id);
      onlineUsers.push({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        role: u.role,
        isActive: u.isActive,
        status: "ONLINE",
        lastActiveAt: row.lastSeenAt,
        lastLoginAt: u.lastLoginAt,
        activeSessionCount: sessionCount,
      });
    }

    const offlineRawUsers = await prisma.user.findMany({
      where: onlineIds.size > 0 ? { id: { notIn: Array.from(onlineIds) } } : undefined,
      select: {
        id: true,
        fullName: true,
        email: true,
        role: true,
        isActive: true,
        lastLoginAt: true,
        userPresence: {
          select: {
            lastSeenAt: true,
          },
        },
      },
      orderBy: [{ lastLoginAt: "desc" }, { createdAt: "desc" }],
      take: limit,
    });

    const offlineUsers: PresenceUserEntry[] = offlineRawUsers.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      status: "OFFLINE",
      lastActiveAt: u.userPresence?.lastSeenAt ?? u.lastLoginAt ?? null,
      lastLoginAt: u.lastLoginAt,
      activeSessionCount: sessionCountMap.get(u.id) || 0,
    }));

    return {
      serverTime: now.toISOString(),
      onlineWindowSeconds: Math.floor(PRESENCE_ONLINE_WINDOW_MS / 1000),
      onlineCount: onlineUsers.length,
      offlineCount: Math.max(0, totalUsersCount - onlineUsers.length),
      activeSessionsCount,
      onlineUsers: onlineUsers.slice(0, limit),
      offlineUsers,
      recentAuthEvents: recentLogs.map((log) => ({
        id: log.id,
        email: log.email,
        role: log.role,
        eventType:
          log.failureReason === "LOGOUT"
            ? "LOGOUT"
            : log.success
            ? "LOGIN"
            : "LOGIN_FAILED",
        success: log.success,
        failureReason: log.failureReason,
        createdAt: log.createdAt,
      })),
    };
  }
}
