const webpack = require("webpack");

module.exports = {
  // How long `nextron` (npm run dev) waits for `next dev` to open the renderer
  // port. It checks every 500 ms and moves on as soon as the port opens. Left
  // unset, it gives up after about 2 s, so a slow start on a busy machine
  // failed with "Failed to start renderer process with port 8888 in 0ms".
  startupDelay: 60_000,
  // The GitHub OAuth App client ID is public. Only the ID is embedded, never a
  // client secret.
  webpack: (config) => {
    config.plugins.push(
      new webpack.DefinePlugin({
        "process.env.SNAPFLOW_BUILT_IN_GITHUB_CLIENT_ID": JSON.stringify(
          process.env.GITHUB_CLIENT_ID || ""
        ),
      })
    );
    return config;
  },
};
