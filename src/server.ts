import app from "./app.js";
import { config } from "./app/config/index.js";

// local development: a normal http server. on vercel the exported app is used as the function
if (!process.env.VERCEL) {
  app.listen(config.port, () => {
    console.log(`${config.siteName} API running on http://localhost:${config.port}`);
  });
}

export default app;
