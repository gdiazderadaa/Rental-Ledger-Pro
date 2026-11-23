
import express, { type Express, Request, Response } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
// @ts-ignore
const pinoHttpHandler = typeof pinoHttp === "function" ? pinoHttp : pinoHttp.default;
import router from "./routes/index";
import gmailOAuthRouter from "./routes/gmailOAuth";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttpHandler({
    logger,
    serializers: {
      req(req: Request) {
        return {
          // @ts-ignore
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res: Response) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  })
);
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api/gmail/oauth", gmailOAuthRouter);
app.use("/api", router);


export default app;
