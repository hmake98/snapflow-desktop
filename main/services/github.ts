/**
 * GitHub connector: signs in with GitHub's device flow, or takes a token the
 * user pastes, then reads repositories for the connector. Device flow needs
 * only a public OAuth App client ID (`GITHUB_CLIENT_ID`), so no client secret
 * is shipped in the app. Tokens are kept on this computer only.
 */

import axios from "axios";
import log from "electron-log";
import { githubClientId } from "../utils/dev-env";

export interface GitHubRepository {
  id: number;
  name: string;
  full_name: string;
  owner: {
    login: string;
  };
  description?: string;
  url: string;
}

export interface GitHubUser {
  login: string;
  name?: string;
  avatar_url?: string;
}

export interface DeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class GitHubService {
  private readonly authBaseUrl = "https://github.com/login";
  private readonly apiBaseUrl = "https://api.github.com";

  constructor(
    private readonly clientIdSource: () => string | undefined = () =>
      githubClientId(),
    private readonly sleep: (ms: number) => Promise<unknown> = wait,
    private readonly now: () => number = Date.now
  ) {}

  /** True when this build has a client ID for device-flow sign-in. */
  get canSignIn(): boolean {
    return !!this.clientIdSource();
  }

  private get clientId(): string {
    const id = this.clientIdSource();
    if (!id) {
      throw new Error(
        "GitHub sign-in is not set up in this build. Paste a personal access token instead."
      );
    }
    return id;
  }

  /** Ask GitHub for a code the user enters at `verificationUri`. */
  async startDeviceFlow(): Promise<DeviceCode> {
    const response = await axios.post(
      `${this.authBaseUrl}/device/code`,
      { client_id: this.clientId, scope: "repo read:user" },
      { headers: { Accept: "application/json" } }
    );
    const data = response.data;
    if (!data?.device_code || !data?.user_code) {
      throw new Error(
        data?.error_description ||
          "GitHub did not return a sign-in code. Check that device flow is enabled for the OAuth App."
      );
    }
    return {
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri,
      expiresIn: data.expires_in ?? 900,
      interval: data.interval ?? 5,
    };
  }

  /**
   * Wait until the user approves the code in the browser, then return the
   * access token. `isCancelled` stops waiting for an abandoned sign-in.
   */
  async waitForDeviceToken(
    code: DeviceCode,
    isCancelled: () => boolean = () => false
  ): Promise<string> {
    const deadline = this.now() + code.expiresIn * 1000;
    let interval = code.interval;

    while (this.now() < deadline) {
      await this.sleep(interval * 1000);
      if (isCancelled()) throw new Error("GitHub sign-in was cancelled");

      const response = await axios.post(
        `${this.authBaseUrl}/oauth/access_token`,
        {
          client_id: this.clientId,
          device_code: code.deviceCode,
          grant_type: DEVICE_GRANT,
        },
        { headers: { Accept: "application/json" } }
      );
      const { access_token, error, error_description } = response.data ?? {};
      if (access_token) return access_token;

      if (error === "authorization_pending") continue;
      if (error === "slow_down") {
        interval += 5;
        continue;
      }
      if (error === "access_denied") {
        throw new Error("GitHub sign-in was declined");
      }
      if (error === "expired_token") break;
      throw new Error(error_description || error || "GitHub sign-in failed");
    }
    throw new Error("The GitHub sign-in code expired. Start sign-in again.");
  }

  /**
   * Fetch authenticated user's profile
   */
  async getCurrentUser(accessToken: string): Promise<GitHubUser> {
    try {
      const response = await axios.get(`${this.apiBaseUrl}/user`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github.v3+json",
        },
      });

      const user: GitHubUser = {
        login: response.data.login,
        name: response.data.name,
        avatar_url: response.data.avatar_url,
      };

      return user;
    } catch (error) {
      log.error(
        "[GitHub] ✗ Failed to fetch user profile:",
        error.response?.data || error.message
      );
      throw new Error(
        `Failed to fetch GitHub user profile: ${error.response?.data?.message || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Fetch user's accessible repositories
   */
  async getRepositories(accessToken: string): Promise<GitHubRepository[]> {
    try {
      const repos: GitHubRepository[] = [];
      let page = 1;
      const perPage = 100;
      let hasMore = true;

      while (hasMore && page <= 10) {
        // Limit to 1000 repos for performance
        const response = await axios.get(`${this.apiBaseUrl}/user/repos`, {
          params: {
            page,
            per_page: perPage,
            sort: "updated",
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/vnd.github.v3+json",
          },
        });

        repos.push(...response.data);
        hasMore = response.data.length === perPage;
        page++;
      }

      return repos;
    } catch (error) {
      log.error(
        "[GitHub] ✗ Failed to fetch repositories:",
        error.response?.data || error.message
      );
      throw new Error(
        `Failed to fetch GitHub repositories: ${error.response?.data?.message || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Validate access token and check repository access
   */
  async validateToken(
    accessToken: string,
    owner: string,
    repo: string
  ): Promise<boolean> {
    try {
      const response = await axios.get(
        `${this.apiBaseUrl}/repos/${owner}/${repo}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/vnd.github.v3+json",
          },
        }
      );

      // Check if we have push or admin permissions
      const permissions = response.data.permissions;
      const canPush = permissions?.push === true || permissions?.admin === true;

      if (!canPush) {
        log.warn("[GitHub] ✗ Token lacks push/admin permissions");
      }

      return canPush;
    } catch (error) {
      log.error(
        "[GitHub] ✗ Token validation failed:",
        error.response?.status,
        error.message
      );
      return false;
    }
  }
}

export const githubService = new GitHubService();
