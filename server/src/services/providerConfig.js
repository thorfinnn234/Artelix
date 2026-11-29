import { httpError, withDeveloperNote } from "../utils/httpError.js";

// Third-party integrations (SMS, identity, bank) are picked per environment
// with an env variable, e.g. OTP_PROVIDER=mock. Nothing is assumed: when the
// variable is unset the feature is unavailable (503), and "mock" is refused
// when NODE_ENV=production. A server deployed without this configuration
// therefore fails closed instead of accepting fake codes or fake checks.
export function resolveProvider(service, envName, providers) {
  const name = String(process.env[envName] || "").trim().toLowerCase();
  const provider = providers[name];

  let problem = "";
  if (!name) problem = `${envName} is not set. Use "mock" for local development or configure a real provider.`;
  else if (!provider) problem = `Unknown provider "${name}" in ${envName}.`;
  else if (name === "mock" && process.env.NODE_ENV === "production") {
    problem = `The mock provider is disabled in production. Set ${envName} to a real provider.`;
  }

  if (problem) {
    console.error(`[${service}] ${problem}`);
    throw httpError(withDeveloperNote(`${service} is unavailable right now. Please try again later.`, problem), 503);
  }
  return provider;
}
