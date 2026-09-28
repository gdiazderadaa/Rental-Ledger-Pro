import { Request, Response, NextFunction } from "express";

export const basicAuth = (req: Request, res: Response, next: NextFunction) => {
  const authUser = process.env.AUTH_USER;
  const authPassword = process.env.AUTH_PASSWORD;

  console.log("AUTH_USER:", authUser);
  console.log("AUTH_PASSWORD:", authPassword ? "***" : undefined);

  // Si no hay credenciales configuradas, permitir acceso (para desarrollo)
  if (!authUser || !authPassword) {
    return next();
  }

  const authHeader = req.headers.authorization;

  if (!authHeader) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Rental Ledger Pro"');
    return res.status(401).json({ error: "Autenticación requerida" });
  }

  try {
    const decoded = Buffer.from(authHeader.split(" ")[1], "base64").toString("utf-8");
    const [username, password] = decoded.split(":");

    console.log("Decoded:", decoded);
    console.log("Username:", username);
    console.log("Password:", password ? "***" : undefined);
    console.log("Expected user:", authUser);
    console.log("Match:", username === authUser && password === authPassword);

    if (username === authUser && password === authPassword) {
      next();
    } else {
      res.setHeader("WWW-Authenticate", 'Basic realm="Rental Ledger Pro"');
      return res.status(401).json({ error: "Credenciales inválidas" });
    }
  } catch (error) {
    console.error("Auth error:", error);
    res.setHeader("WWW-Authenticate", 'Basic realm="Rental Ledger Pro"');
    return res.status(401).json({ error: "Error de autenticación" });
  }
};
