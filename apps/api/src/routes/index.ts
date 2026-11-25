import { Router, type IRouter } from "express";
import healthRouter from "./health";
import reservationsRouter from "./reservations";
import cleaningsRouter from "./cleanings";
import importRouter from "./import";
import settingsRouter from "./settings";
import expensesRouter from "./expenses";
import { basicAuth } from "../middlewares/auth";
import integrationsRouter from "./integrations";
import gmailRouter from "./gmail";
import { pushAdminRouter } from "./pushRoutes";

const router: IRouter = Router();

// Health check no requiere autenticación
router.use(healthRouter);

// Las demás rutas requieren autenticación
router.use(basicAuth);
router.use(pushAdminRouter);
router.use(reservationsRouter);
router.use(cleaningsRouter);
router.use(importRouter);
router.use(settingsRouter);
router.use(expensesRouter);
router.use(integrationsRouter);
router.use(gmailRouter);

export default router;
