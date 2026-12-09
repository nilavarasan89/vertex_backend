import { Router } from "express";
import { ProfileController } from "../controllers/profile.controller";
import { authenticateToken } from "../middlewares/auth.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import { avatarUpload } from "../middlewares/upload.middleware";
import { updateProfileSchema } from "../schemas/profile.schema";

export const profileRouter = Router();

profileRouter.use(authenticateToken);

profileRouter.get("/", ProfileController.getProfile);
profileRouter.patch("/", validateBody(updateProfileSchema), ProfileController.updateProfile);
profileRouter.post("/avatar", avatarUpload.single("avatar"), ProfileController.uploadAvatar);
profileRouter.delete("/", ProfileController.deleteAccount);
