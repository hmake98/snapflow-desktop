const webpack = require("webpack");

module.exports = {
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
