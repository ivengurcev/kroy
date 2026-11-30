import { pool } from "../db/client.mjs";
import { changeUserPassword } from "../db/passwordRecovery.mjs";
import readPassword from "./readPassword.mjs";

try {
  const [email, ...extra] = process.argv.slice(2);
  if (!email?.trim() || email.startsWith("-") || extra.length) {
    throw new Error("Использование: bun run user:password <email>");
  }
  const password = await readPassword("Новый пароль: ");
  const confirmation = await readPassword("Повторите новый пароль: ");
  if (password !== confirmation) throw new Error("Пароли не совпадают");
  if (!(await changeUserPassword(email, password))) throw new Error("Пользователь не найден");
  console.log("Пароль изменён. Предыдущие сессии завершены.");
} catch (error) {
  console.error(error.code ? "Не удалось изменить пароль" : error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
