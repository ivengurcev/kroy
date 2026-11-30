import { emitKeypressEvents } from "node:readline";

export default function readPassword(prompt = "Пароль: ") {
  const input = process.stdin;
  if (!input.isTTY || !process.stdout.isTTY) {
    throw new Error("Для скрытого ввода пароля нужен интерактивный терминал");
  }
  return new Promise((resolve, reject) => {
    let password = "";
    const wasRaw = input.isRaw;
    function finish(error) {
      input.removeListener("keypress", onKey);
      input.setRawMode(Boolean(wasRaw));
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(password);
    }
    function onKey(text, key = {}) {
      if (key.ctrl && (key.name === "c" || key.name === "d")) {
        finish(new Error("Ввод отменён"));
      } else if (key.name === "return" || key.name === "enter") {
        finish();
      } else if (key.name === "backspace") {
        password = Array.from(password).slice(0, -1).join("");
      } else if (!key.ctrl && !key.meta && text && !/[\x00-\x1f\x7f]/.test(text)) {
        password += text;
      }
    }
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.on("keypress", onKey);
    input.resume();
    process.stdout.write(prompt);
  });
}
