const webpack = require("webpack");
const publicBuildValues = require("./scripts/public-build-values");

module.exports = {
  // How long `nextron` (npm run dev) waits for `next dev` to open the renderer
  // port. It checks every 500 ms and moves on as soon as the port opens. Left
  // unset, it gives up after about 2 s, so a slow start on a busy machine
  // failed with "Failed to start renderer process with port 8888 in 0ms".
  startupDelay: 60_000,
  // The GitHub OAuth App client ID and the Appwrite endpoint and project ID are
  // public. Only these are embedded, never a client secret or an API key.
  webpack: (config) => {
    const values = publicBuildValues(process.env);
    config.plugins.push(
      new webpack.DefinePlugin({
        "process.env.SNAPFLOW_BUILT_IN_GITHUB_CLIENT_ID": JSON.stringify(
          values.GITHUB_CLIENT_ID
        ),
        "process.env.SNAPFLOW_BUILT_IN_APPWRITE_ENDPOINT": JSON.stringify(
          values.APPWRITE_ENDPOINT
        ),
        "process.env.SNAPFLOW_BUILT_IN_APPWRITE_PROJECT_ID": JSON.stringify(
          values.APPWRITE_PROJECT_ID
        ),
      })
    );
    return config;
  },
};
