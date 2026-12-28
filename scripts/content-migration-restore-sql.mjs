const transactionTimeoutStatement = "SET transaction_timeout = 0;";

export function compatibleRestoreSql(sql) {
  const lines = sql.split("\n");
  const statementIndex = lines.indexOf(transactionTimeoutStatement);
  if (statementIndex === -1) return sql;
  const firstDataIndex = lines.findIndex((line) =>
    line.startsWith("COPY ") || line.startsWith("INSERT INTO "));
  if (firstDataIndex !== -1 && statementIndex > firstDataIndex) {
    throw new Error("Refusing to filter a transaction timeout statement outside the dump header");
  }
  if (lines.indexOf(transactionTimeoutStatement, statementIndex + 1) !== -1) {
    throw new Error("Repeated transaction timeout statements are not accepted");
  }
  lines.splice(statementIndex, 1);
  return lines.join("\n");
}
