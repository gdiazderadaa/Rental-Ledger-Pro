import { Router, type IRouter } from "express";
import healthRouter from "./health";
import reservationsRouter from "./reservations";
import cleaningsRouter from "./cleanings";
import importRouter from "./import";
import settingsRouter from "./settings";

const router: IRouter = Router();

router.use(healthRouter);
router.use(reservationsRouter);
router.use(cleaningsRouter);
router.use(importRouter);
router.use(settingsRouter);

export default router;
