export const normalizeEmail = (email) => (typeof email === "string" ? email.trim().toLowerCase() : "");
export const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
export function validatePassword(p) {
  if (!p || typeof p !== "string") return { valid: false, message: "密码不能为空" };
  for (const [bad, message] of [[p.length < 8, "密码长度至少为 8 个字符"], [!/[A-Z]/.test(p), "密码必须包含至少一个大写字母"], [!/[a-z]/.test(p), "密码必须包含至少一个小写字母"], [!/[0-9]/.test(p), "密码必须包含至少一个数字"]]) if (bad) return { valid: false, message };
  return { valid: true };
}
