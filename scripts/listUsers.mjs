import { pool } from "../db/client.mjs";

try {
  const { rows: users } = await pool.query(
    `SELECT u.email,
            u.status,
            u.is_superadmin,
            u.created_at,
            string_agg(s.slug || ' (' || sm.role::text || ')', ', ' ORDER BY s.slug) AS memberships
     FROM users u
     LEFT JOIN site_memberships sm ON sm.user_id = u.id
     LEFT JOIN sites s ON s.id = sm.site_id
     GROUP BY u.id
     ORDER BY lower(u.email)`,
  );

  if (users.length === 0) {
    console.log("Пользователей пока нет.");
  } else {
    console.table(
      users.map((user) => ({
        Email: user.email,
        Статус: user.status,
        Superadmin: user.is_superadmin,
        "Создан (UTC)": user.created_at.toISOString().slice(0, 19).replace("T", " "),
        "Сайты (роли)": user.memberships ?? "—",
      })),
    );
  }
} catch (error) {
  console.error(`Не удалось получить список пользователей: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
