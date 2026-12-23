// The only settings a build embeds. All are public. A value that does not look like
// what its name says, such as a client secret or an API key, stops the build.

// GitHub client IDs and Appwrite project IDs are at most 36 characters. Client
// secrets, tokens and API keys are longer.
const isPublicId = (value) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(value);

const isPublicAddress = (value) => {
  if (!URL.canParse(value)) return false;
  const { protocol, username, password, search, hash } = new URL(value);
  return protocol === "https:" && !(username || password || search || hash);
};

const settings = {
  GITHUB_CLIENT_ID: [isPublicId, "a GitHub OAuth app client ID"],
  APPWRITE_ENDPOINT: [isPublicAddress, "a plain https:// address"],
  APPWRITE_PROJECT_ID: [isPublicId, "an Appwrite project ID"],
};

/** The public settings in `env`, with "" for each one that is not set. */
module.exports = (env) =>
  Object.fromEntries(
    Object.entries(settings).map(([name, [isValid, expected]]) => {
      const value = (env[name] || "").trim();
      if (value && !isValid(value)) {
        throw new Error(
          `Build stopped: ${name} does not look like ${expected}. Builds may contain only public values. See docs/secrets.md.`
        );
      }
      return [name, value];
    })
  );
