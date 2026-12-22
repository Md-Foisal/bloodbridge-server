import { randomBytes, scrypt } from "node:crypto";

// same format better auth uses for email + password accounts ("salt:key", scrypt N=16384 r=16 p=1, 64 bytes),
// so seeded users can log in on the site like anyone who signed up there
export function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, 64, { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 }, (err, key) => {
      if (err) reject(err);
      else resolve(`${salt}:${key.toString("hex")}`);
    });
  });
}
