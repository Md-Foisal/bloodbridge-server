import type { Request, Response } from "express";
import { AppError } from "../../utils/AppError.js";
import { chatService } from "./chat.service.js";

export const chatController = {
  // plain text stream, the client reads it with response.body.getReader()
  async chat(req: Request, res: Response) {
    const pieces = chatService.stream(req.body.messages);

    // wait for the first piece before sending headers, so a gemini error can still be a json 502
    let first: IteratorResult<string>;
    try {
      first = await pieces.next();
    } catch (err) {
      if (err instanceof AppError) throw err;
      console.error("chat:", err instanceof Error ? err.message : err);
      throw new AppError(502, "The assistant could not answer right now, please try again", "CHAT_FAILED");
    }

    res.status(200).set({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    });
    if (!first.done) res.write(first.value);

    try {
      for await (const piece of pieces) res.write(piece);
    } catch (err) {
      console.error("chat stream:", err instanceof Error ? err.message : err);
      res.write("\n\n(The answer was cut off, please ask again.)");
    }
    res.end();
  },
};
