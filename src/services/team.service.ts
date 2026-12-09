import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import {
  CreateTeamInput,
  UpdateTeamInput,
  InviteMemberInput,
} from "../schemas/team.schema";
import { hashToken } from "../utils/token";

export class TeamService {
  /**
   * Creates a new team and registers the creator as OWNER.
   */
  public static async createTeam(userId: string, input: CreateTeamInput) {
    const result = await prisma.$transaction(async (tx) => {
      const team = await tx.team.create({
        data: {
          name: input.name,
          description: input.description || null,
          avatarUrl: input.avatarUrl || null,
          ownerId: userId,
        },
      });

      const member = await tx.teamMember.create({
        data: {
          teamId: team.id,
          userId,
          role: "OWNER",
        },
      });

      return { team, member };
    });

    return result.team;
  }

  /**
   * Retrieves all teams the user is a member or owner of.
   */
  public static async getUserTeams(userId: string) {
    const memberships = await prisma.teamMember.findMany({
      where: { userId },
      include: {
        team: {
          include: {
            owner: {
              select: { id: true, email: true, fullName: true, avatarUrl: true },
            },
            _count: {
              select: { members: true },
            },
          },
        },
      },
      orderBy: { joinedAt: "desc" },
    });

    return memberships.map((m) => ({
      id: m.team.id,
      name: m.team.name,
      description: m.team.description,
      avatarUrl: m.team.avatarUrl,
      ownerId: m.team.ownerId,
      owner: m.team.owner,
      myRole: m.role,
      memberCount: m.team._count.members,
      joinedAt: m.joinedAt,
      createdAt: m.team.createdAt,
    }));
  }

  /**
   * Retrieves single team details with member roster and pending invitations.
   */
  public static async getTeamById(userId: string, teamId: string) {
    const membership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId },
      },
    });

    if (!membership) {
      throw new AppError(403, "Forbidden", "You do not have access to this team");
    }

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      include: {
        owner: {
          select: { id: true, email: true, fullName: true, avatarUrl: true },
        },
        members: {
          include: {
            user: {
              select: { id: true, email: true, fullName: true, avatarUrl: true },
            },
          },
          orderBy: { joinedAt: "asc" },
        },
        invitations: {
          where: {
            status: "PENDING",
            expiresAt: { gt: new Date() },
          },
          include: {
            inviter: {
              select: { id: true, email: true, fullName: true },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });

    if (!team) {
      throw new AppError(404, "NotFound", "Team not found");
    }

    const canManage = membership.role === "OWNER" || membership.role === "ADMIN";

    return {
      id: team.id,
      name: team.name,
      description: team.description,
      avatarUrl: team.avatarUrl,
      ownerId: team.ownerId,
      owner: team.owner,
      myRole: membership.role,
      members: team.members.map((m) => ({
        id: m.id,
        userId: m.userId,
        role: m.role,
        joinedAt: m.joinedAt,
        user: m.user,
      })),
      invitations: canManage ? team.invitations : [],
      createdAt: team.createdAt,
      updatedAt: team.updatedAt,
    };
  }

  /**
   * Updates team metadata.
   */
  public static async updateTeam(userId: string, teamId: string, input: UpdateTeamInput) {
    const membership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId },
      },
    });

    if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
      throw new AppError(403, "Forbidden", "Only team owners or admins can update team settings");
    }

    const updated = await prisma.team.update({
      where: { id: teamId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      },
    });

    return updated;
  }

  /**
   * Deletes a team.
   */
  public static async deleteTeam(userId: string, teamId: string) {
    const team = await prisma.team.findUnique({
      where: { id: teamId },
    });

    if (!team) {
      throw new AppError(404, "NotFound", "Team not found");
    }

    if (team.ownerId !== userId) {
      throw new AppError(403, "Forbidden", "Only the team owner can delete this team");
    }

    await prisma.team.delete({
      where: { id: teamId },
    });

    return { message: "Team deleted successfully" };
  }

  /**
   * Invites a new member by email.
   */
  public static async inviteMember(userId: string, teamId: string, input: InviteMemberInput) {
    const membership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId },
      },
    });

    if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
      throw new AppError(403, "Forbidden", "Only team owners or admins can invite new members");
    }

    // Check if target user is already a member
    const existingUser = await prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true },
    });

    if (existingUser) {
      const alreadyMember = await prisma.teamMember.findUnique({
        where: {
          teamId_userId: { teamId, userId: existingUser.id },
        },
      });

      if (alreadyMember) {
        throw new AppError(400, "BadRequest", "This user is already a member of the team");
      }
    }

    // Generate unique invitation token
    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    const invitation = await prisma.teamInvitation.create({
      data: {
        teamId,
        email: input.email,
        role: input.role,
        inviterId: userId,
        invitedId: existingUser?.id || null,
        tokenHash,
        expiresAt,
        status: "PENDING",
      },
    });

    return {
      message: `Invitation sent to ${input.email}`,
      invitation: {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
      },
    };
  }

  /**
   * Lists pending invitations addressed to the authenticated user's email.
   */
  public static async getPendingInvitations(userEmail: string) {
    const invitations = await prisma.teamInvitation.findMany({
      where: {
        email: userEmail.toLowerCase(),
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
      include: {
        team: {
          select: { id: true, name: true, description: true, avatarUrl: true },
        },
        inviter: {
          select: { id: true, email: true, fullName: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return invitations.map((inv) => ({
      id: inv.id,
      teamId: inv.teamId,
      teamName: inv.team.name,
      teamDescription: inv.team.description,
      teamAvatar: inv.team.avatarUrl,
      role: inv.role,
      inviterName: inv.inviter.fullName || inv.inviter.email,
      expiresAt: inv.expiresAt,
      createdAt: inv.createdAt,
    }));
  }

  /**
   * Responds to an invitation (Accept / Reject).
   */
  public static async respondInvitation(
    userId: string,
    userEmail: string,
    invitationId: string,
    accept: boolean
  ) {
    const invitation = await prisma.teamInvitation.findUnique({
      where: { id: invitationId },
      include: { team: true },
    });

    if (!invitation) {
      throw new AppError(404, "NotFound", "Invitation not found");
    }

    if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
      throw new AppError(403, "Forbidden", "This invitation is not addressed to you");
    }

    if (invitation.status !== "PENDING") {
      throw new AppError(400, "BadRequest", `Invitation has already been ${invitation.status.toLowerCase()}`);
    }

    if (invitation.expiresAt < new Date()) {
      await prisma.teamInvitation.update({
        where: { id: invitationId },
        data: { status: "EXPIRED" },
      });
      throw new AppError(400, "BadRequest", "This invitation has expired");
    }

    if (accept) {
      await prisma.$transaction(async (tx) => {
        // Upsert team membership
        await tx.teamMember.upsert({
          where: {
            teamId_userId: { teamId: invitation.teamId, userId },
          },
          update: {
            role: invitation.role,
          },
          create: {
            teamId: invitation.teamId,
            userId,
            role: invitation.role,
          },
        });

        await tx.teamInvitation.update({
          where: { id: invitationId },
          data: {
            status: "ACCEPTED",
            invitedId: userId,
          },
        });
      });

      return {
        message: `You have joined "${invitation.team.name}" as ${invitation.role}`,
        teamId: invitation.teamId,
      };
    } else {
      await prisma.teamInvitation.update({
        where: { id: invitationId },
        data: { status: "REJECTED" },
      });

      return { message: "Invitation declined" };
    }
  }

  /**
   * Updates a member's role within a team.
   */
  public static async updateMemberRole(
    userId: string,
    teamId: string,
    targetUserId: string,
    newRole: string
  ) {
    const myMembership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId },
      },
    });

    if (!myMembership || (myMembership.role !== "OWNER" && myMembership.role !== "ADMIN")) {
      throw new AppError(403, "Forbidden", "Only team owners or admins can modify member roles");
    }

    const targetMembership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId: targetUserId },
      },
    });

    if (!targetMembership) {
      throw new AppError(404, "NotFound", "Member not found in this team");
    }

    if (targetMembership.role === "OWNER") {
      throw new AppError(400, "BadRequest", "Cannot change role of the team owner");
    }

    if (myMembership.role === "ADMIN" && newRole === "OWNER") {
      throw new AppError(403, "Forbidden", "Only the owner can transfer ownership");
    }

    const updated = await prisma.teamMember.update({
      where: {
        teamId_userId: { teamId, userId: targetUserId },
      },
      data: { role: newRole },
    });

    return {
      message: `Role updated to ${newRole}`,
      member: updated,
    };
  }

  /**
   * Removes a member or leaves the team.
   */
  public static async removeMember(
    userId: string,
    teamId: string,
    targetUserId: string
  ) {
    const isSelf = userId === targetUserId;

    const targetMembership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId: targetUserId },
      },
    });

    if (!targetMembership) {
      throw new AppError(404, "NotFound", "Member not found in this team");
    }

    if (isSelf) {
      if (targetMembership.role === "OWNER") {
        throw new AppError(400, "BadRequest", "Team owners cannot leave their team. You must transfer ownership or delete the team.");
      }

      await prisma.teamMember.delete({
        where: {
          teamId_userId: { teamId, userId: targetUserId },
        },
      });

      return { message: "You have left the team" };
    }

    // Removing another member
    const myMembership = await prisma.teamMember.findUnique({
      where: {
        teamId_userId: { teamId, userId },
      },
    });

    if (!myMembership || (myMembership.role !== "OWNER" && myMembership.role !== "ADMIN")) {
      throw new AppError(403, "Forbidden", "Only owners or admins can remove team members");
    }

    if (targetMembership.role === "OWNER") {
      throw new AppError(403, "Forbidden", "Cannot remove the team owner");
    }

    if (myMembership.role === "ADMIN" && targetMembership.role === "ADMIN") {
      throw new AppError(403, "Forbidden", "Admins cannot remove other admins");
    }

    await prisma.teamMember.delete({
      where: {
        teamId_userId: { teamId, userId: targetUserId },
      },
    });

    return { message: "Member removed from team" };
  }
}
