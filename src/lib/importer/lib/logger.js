// One-line JSON logs. Render's log viewer collapses multi-line output, and a
// failed import is something you read days later from a log search, so every
// event carries the job id rather than relying on surrounding lines.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[process.env.LOG_LEVEL ?? "info"] ?? LEVELS.info;

function emit(level, message, fields) {
  if (LEVELS[level] < threshold) return;
  const line = { ts: new Date().toISOString(), level, message, ...fields };
  const text = JSON.stringify(line);
  if (level === "error" || level === "warn") console.error(text);
  else console.log(text);
}

export const log = {
  debug: (message, fields = {}) => emit("debug", message, fields),
  info: (message, fields = {}) => emit("info", message, fields),
  warn: (message, fields = {}) => emit("warn", message, fields),
  error: (message, fields = {}) => emit("error", message, fields),
  // Errors don't survive JSON.stringify — they serialise to {}.
  child: (base) => ({
    debug: (m, f = {}) => emit("debug", m, { ...base, ...f }),
    info: (m, f = {}) => emit("info", m, { ...base, ...f }),
    warn: (m, f = {}) => emit("warn", m, { ...base, ...f }),
    error: (m, f = {}) => emit("error", m, { ...base, ...f }),
  }),
};

export function errorFields(err) {
  if (!err) return { error: "unknown error" };
  return { error: err.message ?? String(err), stack: err.stack };
}
