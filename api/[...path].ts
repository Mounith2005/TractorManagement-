import type { VercelRequest, VercelResponse } from "@vercel/node";
import { app, initialize } from "../services/api/src";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  await initialize();
  app(req, res);
}
