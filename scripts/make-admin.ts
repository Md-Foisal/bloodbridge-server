// gives the admin role to an account that already signed up on the site:
//   npm run make-admin -- someone@mail.com
import { closeDb, getDb } from "../src/app/config/db.js";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes("@")) {
  console.log("usage: npm run make-admin -- <email>");
  process.exit(1);
}

try {
  const users = (await getDb()).collection("user");
  const result = await users.updateOne({ email }, { $set: { role: "admin", status: "active", updatedAt: new Date() } });
  console.log(result.matchedCount ? `${email} is an admin now` : `no account with the email ${email}, sign up on the site first`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await closeDb();
}
