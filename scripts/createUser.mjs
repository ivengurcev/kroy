import { pool } from "../db/client.mjs";
import { createUser } from "../db/users.mjs";
import readPassword from "./readPassword.mjs";

try {
  const [email, flag, ...extra] = process.argv.slice(2);
  if (!email || email.startsWith("--") || extra.length || (flag && flag !== "--superadmin")) {
    throw new Error("Использование: bun run user:create <email> [--superadmin]");
  }
  const password = await readPassword();
  const user = await createUser({ email, password, is_superadmin: flag === "--superadmin" });
  console.log(`Создан пользователь: ${user.email}${user.is_superadmin ? " (superadmin)" : ""}`);
} catch (error) {
  // Ошибки PostgreSQL могут содержать детали записи: не выводим их в терминал.
  console.error(error.code && error.code !== "EMAIL_EXISTS"
    ? "Не удалось создать пользователя: ошибка базы данных"
    : error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
