// An Error carrying an HTTP status; the global error handler sends its message.
export function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

// Appends a setup hint for developers. Production responses stay generic.
export function withDeveloperNote(message, note) {
  return process.env.NODE_ENV === "production" ? message : `${message} Developer note: ${note}`;
}
