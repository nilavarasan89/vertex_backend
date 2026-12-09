import { Request, Response, NextFunction } from "express";
import { TeamService } from "../services/team.service";

export class TeamController {
  public static async createTeam(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const team = await TeamService.createTeam(userId, req.body);
      res.status(201).json({ success: true, message: "Team created successfully", data: team });
    } catch (err) {
      next(err);
    }
  }

  public static async getUserTeams(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teams = await TeamService.getUserTeams(userId);
      res.status(200).json({ success: true, data: teams });
    } catch (err) {
      next(err);
    }
  }

  public static async getTeamById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = Array.isArray(req.params.teamId) ? req.params.teamId[0] : req.params.teamId;
      const team = await TeamService.getTeamById(userId, teamId);
      res.status(200).json({ success: true, data: team });
    } catch (err) {
      next(err);
    }
  }

  public static async updateTeam(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = Array.isArray(req.params.teamId) ? req.params.teamId[0] : req.params.teamId;
      const updated = await TeamService.updateTeam(userId, teamId, req.body);
      res.status(200).json({ success: true, message: "Team updated successfully", data: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async deleteTeam(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = Array.isArray(req.params.teamId) ? req.params.teamId[0] : req.params.teamId;
      const result = await TeamService.deleteTeam(userId, teamId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async inviteMember(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = Array.isArray(req.params.teamId) ? req.params.teamId[0] : req.params.teamId;
      const result = await TeamService.inviteMember(userId, teamId, req.body);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async getPendingInvitations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userEmail = req.user!.email;
      const invitations = await TeamService.getPendingInvitations(userEmail);
      res.status(200).json({ success: true, data: invitations });
    } catch (err) {
      next(err);
    }
  }

  public static async respondInvitation(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const userEmail = req.user!.email;
      const invitationId = Array.isArray(req.params.invitationId) ? req.params.invitationId[0] : req.params.invitationId;
      const { accept } = req.body;
      const result = await TeamService.respondInvitation(userId, userEmail, invitationId, Boolean(accept));
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async updateMemberRole(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = Array.isArray(req.params.teamId) ? req.params.teamId[0] : req.params.teamId;
      const memberUserId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
      const { role } = req.body;
      const result = await TeamService.updateMemberRole(userId, teamId, memberUserId, role);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }

  public static async removeMember(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const teamId = Array.isArray(req.params.teamId) ? req.params.teamId[0] : req.params.teamId;
      const memberUserId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
      const result = await TeamService.removeMember(userId, teamId, memberUserId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
}
