import { Router } from "express";
import { TeamController } from "../controllers/team.controller";
import { authenticateToken } from "../middlewares/auth.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import {
  createTeamSchema,
  updateTeamSchema,
  inviteMemberSchema,
  respondInvitationSchema,
  updateMemberRoleSchema,
} from "../schemas/team.schema";

export const teamRouter = Router();

teamRouter.use(authenticateToken);

// Pending invitations for current user
teamRouter.get("/invitations/pending", TeamController.getPendingInvitations);
teamRouter.post(
  "/invitations/:invitationId/respond",
  validateBody(respondInvitationSchema),
  TeamController.respondInvitation
);

// Team CRUD
teamRouter.post("/", validateBody(createTeamSchema), TeamController.createTeam);
teamRouter.get("/", TeamController.getUserTeams);
teamRouter.get("/:teamId", TeamController.getTeamById);
teamRouter.patch("/:teamId", validateBody(updateTeamSchema), TeamController.updateTeam);
teamRouter.delete("/:teamId", TeamController.deleteTeam);

// Member management
teamRouter.post(
  "/:teamId/invitations",
  validateBody(inviteMemberSchema),
  TeamController.inviteMember
);
teamRouter.patch(
  "/:teamId/members/:userId",
  validateBody(updateMemberRoleSchema),
  TeamController.updateMemberRole
);
teamRouter.delete("/:teamId/members/:userId", TeamController.removeMember);
