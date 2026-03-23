import { Router, type IRouter } from "express";
import healthRouter from "./health";
import reservationsRouter from "./reservations";
import cleaningsRouter from "./cleanings";

const router: IRouter = Router();

router.use(healthRouter);
router.use(reservationsRouter);
router.use(cleaningsRouter);

export default router;
