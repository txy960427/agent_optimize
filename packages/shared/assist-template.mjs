/** Only named placeholders are supported; runtime data cannot introduce templates. */
export function assistTemplateVariables(template) {
  const names = [
    ...String(template).matchAll(/\{\{\s*([A-Za-z]\w*)\s*\}\}/g),
  ].map((m) => m[1]);
  const remainder = String(template).replace(
    /\{\{\s*([A-Za-z]\w*)\s*\}\}/g,
    "",
  );
  if (remainder.includes("{{"))
    throw new Error("占位符语法无效，请使用 {{variableName}}。");
  return [...new Set(names)];
}
export function fillAssistTemplate(template, variables = {}) {
  for (const key of assistTemplateVariables(template)) {
    if (!Object.hasOwn(variables, key) || variables[key] == null)
      throw new Error(`缺少变量 ${key}。`);
  }
  return String(template).replace(/\{\{\s*([A-Za-z]\w*)\s*\}\}/g, (_, key) =>
    String(variables[key]),
  );
}
