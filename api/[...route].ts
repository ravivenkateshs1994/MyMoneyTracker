import type { IncomingMessage, ServerResponse } from "node:http";
import { handleApiRequest } from "../server/handler";

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleApiRequest(req, res);
}
