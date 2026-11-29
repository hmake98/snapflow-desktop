import axios from "axios";
import fs from "fs/promises";
import path from "path";
import log from "electron-log";
import { trackerApps, type ZohoApp } from "../data/tracker-apps";

export interface ZohoPortal {
  id?: string;
  portal_id?: string;
  name?: string;
  portal_name?: string;
  owner?: {
    id: string;
    name: string;
    email: string;
    first_name?: string;
    last_name?: string;
  };
  timezone?: string;
  profile?: {
    id: string;
    name: string;
  };
  link?: {
    project?: {
      url: string;
    };
  };
}

export interface ZohoProject {
  id_string: string;
  name: string;
}

export interface ZohoTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  apiDomain?: string;
}

// Zoho's regional accounts servers; a sign-in may name any of these.
const ZOHO_ACCOUNTS_HOSTS = new Set([
  "accounts.zoho.com",
  "accounts.zoho.eu",
  "accounts.zoho.in",
  "accounts.zoho.com.au",
  "accounts.zoho.com.cn",
  "accounts.zoho.jp",
  "accounts.zoho.sa",
  "accounts.zoho.uk",
  "accounts.zohocloud.ca",
]);

export function isZohoAccountsServer(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ZOHO_ACCOUNTS_HOSTS.has(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      (url.pathname === "" || url.pathname === "/") &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export class ZohoService {
  private readonly redirectUri = "http://localhost:3000/auth/zoho/callback";
  private authBaseUrl = "https://accounts.zoho.com/oauth/v2";
  private apiBaseUrl = "https://projectsapi.zoho.com/restapi";
  private accountsServer = "https://accounts.zoho.com";

  /**
   * Set the accounts server based on region (from callback params)
   * This is needed because Zoho uses region-specific OAuth servers
   */
  setAccountsServer(accountsServerUrl: string, _apiDomain?: string): void {
    if (!isZohoAccountsServer(accountsServerUrl)) {
      throw new Error(
        "Zoho returned an unrecognised accounts server. Reconnect Zoho in Settings."
      );
    }
    accountsServerUrl = new URL(accountsServerUrl).origin;
    this.accountsServer = accountsServerUrl;
    this.authBaseUrl = `${accountsServerUrl}/oauth/v2`;

    let domain: string;

    // For Projects API, always extract from accounts server first
    // The api_domain from OAuth might not work directly with Projects API
    // Example: api_domain="zohoapis.in" but Projects API needs "zoho.in"
    const accountsDomain = new URL(accountsServerUrl).hostname.replace(
      "accounts.",
      ""
    );

    // Use the accounts-derived domain for Projects API
    // This is more reliable than the api_domain from OAuth response
    domain = accountsDomain;

    // Construct the Projects API base URL using V3 API (new version)
    // Projects API uses: https://projectsapi.{region}/api/v3/
    this.apiBaseUrl = `https://projectsapi.${domain}/api/v3`;
  }

  constructor(
    private readonly app: () => ZohoApp | null = () => trackerApps.getZoho()
  ) {}

  /** True once the user has entered their own Zoho app details. */
  get isConfigured(): boolean {
    return this.app() !== null;
  }

  private get credentials(): ZohoApp {
    const app = this.app();
    if (!app) {
      throw new Error(
        "Add your Zoho app's client ID and secret in Settings → Connectors first."
      );
    }
    return app;
  }

  private get clientId(): string {
    return this.credentials.clientId;
  }

  private get clientSecret(): string {
    return this.credentials.clientSecret;
  }

  /**
   * Generate Zoho OAuth authorization URL
   */
  getAuthUrl(state: string): string {
    const scopes = [
      "ZohoProjects.portals.READ",
      "ZohoProjects.projects.READ",
      "ZohoProjects.bugs.CREATE",
      "ZohoProjects.bugs.READ",
      "ZohoProjects.bugs.UPDATE",
      "ZohoProjects.bugs.DELETE",
      "ZohoProjects.tasks.CREATE",
    ].join(",");

    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      scope: scopes,
      redirect_uri: this.redirectUri,
      access_type: "offline",
      prompt: "consent",
      state,
    });

    const url = `${this.authBaseUrl}/auth?${params.toString()}`;
    return url;
  }

  /**
   * Exchange authorization code for access and refresh tokens
   */
  async exchangeCodeForTokens(code: string): Promise<ZohoTokens> {
    try {
      const params = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
      });

      const paramsString = params.toString();

      const response = await axios.post(
        `${this.authBaseUrl}/token`,
        paramsString,
        {
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
        }
      );

      const { access_token, refresh_token, expires_in, api_domain } =
        response.data;

      if (!access_token) {
        log.error("[Zoho] No access_token in response data:", response.data);
        throw new Error("No access token in response");
      }

      return {
        accessToken: access_token,
        refreshToken: refresh_token || "",
        expiresIn: expires_in || 3600,
        apiDomain: api_domain,
      };
    } catch (error) {
      log.error("[Zoho] ✗ Token exchange failed");
      log.error(
        "[Zoho] Error type:",
        error instanceof Error ? error.constructor.name : typeof error
      );
      log.error(
        "[Zoho] Error message:",
        error instanceof Error ? error.message : String(error)
      );

      if (error.response) {
        log.error("[Zoho] Response status:", error.response.status);
        log.error(
          "[Zoho] Response headers:",
          JSON.stringify(error.response.headers)
        );
        log.error("[Zoho] Response data:", JSON.stringify(error.response.data));
        log.error("[Zoho] Response data type:", typeof error.response.data);
      } else if (error.request) {
        log.error("[Zoho] Request made but no response received");
        log.error("[Zoho] Request:", error.request);
      } else {
        log.error("[Zoho] Error before request:", error.message);
      }

      if (error.stack) {
        log.error("[Zoho] Stack trace:", error.stack);
      }

      throw new Error(
        `Failed to exchange Zoho authorization code: ${error.response?.data?.error_description || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Fetch list of portals for the authenticated user
   */
  async getPortals(accessToken: string): Promise<ZohoPortal[]> {
    try {
      const endpoint = `${this.apiBaseUrl}/portals`;
      const response = await axios.get(endpoint, {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
        },
      });

      // V3 API returns portals as an array directly, not wrapped in an object
      const portals = Array.isArray(response.data)
        ? response.data
        : response.data.portals || response.data.data || [];

      return portals;
    } catch (error) {
      log.error("[Zoho] ✗ Failed to fetch portals");
      log.error("[Zoho] Error:", error.response?.data || error.message);
      throw new Error(
        `Failed to fetch Zoho portals: ${error.response?.data?.message || error.response?.data?.errorMessage || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Fetch list of projects for a specific portal
   */
  async getProjects(
    accessToken: string,
    portalId: string
  ): Promise<ZohoProject[]> {
    try {
      const endpoint = `${this.apiBaseUrl}/portal/${portalId}/projects`;
      const response = await axios.get(endpoint, {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
        },
      });

      // V3 API returns projects as an array directly, not wrapped in an object
      const projects = Array.isArray(response.data)
        ? response.data
        : response.data.projects || response.data.data || [];

      return projects;
    } catch (error) {
      log.error("[Zoho] ✗ Failed to fetch projects");
      log.error("[Zoho] Error:", error.response?.data || error.message);
      throw new Error(
        `Failed to fetch Zoho projects: ${error.response?.data?.message || error.response?.data?.errorMessage || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Validate access token by fetching portals
   */
  async validateToken(accessToken: string): Promise<boolean> {
    try {
      await this.getPortals(accessToken);
      return true;
    } catch (error) {
      log.warn("[Zoho] ✗ Token validation failed:", error.message);
      return false;
    }
  }

  /**
   * Refresh access token using refresh token
   */
  async refreshAccessToken(refreshToken: string): Promise<string> {
    try {
      const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: this.clientId,
        client_secret: this.clientSecret,
      });

      const response = await axios.post(
        `${this.authBaseUrl}/token`,
        params.toString(),
        {
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
        }
      );

      const { access_token } = response.data;

      if (!access_token) {
        log.error("[Zoho] No access_token in refresh response");
        throw new Error("No access token in refresh response");
      }

      return access_token;
    } catch (error) {
      log.error("[Zoho] ✗ Token refresh failed");
      log.error("[Zoho] Error:", error.response?.data || error.message);
      throw new Error(`Failed to refresh Zoho token: ${error.message}`, {
        cause: error,
      });
    }
  }

  /**
   * Update a bug in a Zoho Projects project
   * Per official Zoho docs: uses REST API endpoint with POST and form-encoded data
   * https://www.zoho.com/projects/help/rest-api/bugs-api.html
   */
  async updateBug(
    accessToken: string,
    portalId: string,
    projectId: string,
    bugId: string,
    updates: { title?: string; description?: string }
  ): Promise<void> {
    try {
      // Use REST API endpoint (not V3) as per Zoho official documentation
      const domain = new URL(this.accountsServer).hostname.replace(
        "accounts.",
        ""
      );
      const restApiBase = `https://projectsapi.${domain}/restapi`;
      const endpoint = `${restApiBase}/portal/${portalId}/projects/${projectId}/bugs/${bugId}/`;

      // Build form-encoded request body
      const bugData = new URLSearchParams();
      if (updates.title !== undefined && updates.title !== null) {
        bugData.append("title", updates.title);
      }
      if (updates.description !== undefined && updates.description !== null) {
        bugData.append("description", updates.description);
      }

      const bodyString = bugData.toString();

      await axios.post(endpoint, bodyString, {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
      });
    } catch (error) {
      log.error("[Zoho] ✗ Failed to update bug");
      log.error("[Zoho] Error status:", error.response?.status);
      log.error(
        "[Zoho] Error data (full):",
        JSON.stringify(error.response?.data, null, 2)
      );
      log.error("[Zoho] Error message:", error.message);

      let errorMsg = error.message;
      if (error.response?.data?.error?.details?.[0]) {
        const detail = error.response.data.error.details[0];
        errorMsg = `${detail.message}`;
      } else if (error.response?.data?.error?.title) {
        errorMsg = error.response.data.error.title;
      } else if (error.response?.data?.error?.message) {
        errorMsg = error.response.data.error.message;
      }

      throw new Error(`Failed to update Zoho bug: ${errorMsg}`, {
        cause: error,
      });
    }
  }

  /**
   * Read a bug's current title and description
   * https://www.zoho.com/projects/help/rest-api/bugs-api.html
   */
  async getBug(
    accessToken: string,
    portalId: string,
    projectId: string,
    bugId: string
  ): Promise<{ title?: string; description?: string }> {
    try {
      const domain = new URL(this.accountsServer).hostname.replace(
        "accounts.",
        ""
      );
      const restApiBase = `https://projectsapi.${domain}/restapi`;
      const endpoint = `${restApiBase}/portal/${portalId}/projects/${projectId}/bugs/${bugId}/`;

      const response = await axios.get(endpoint, {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
        },
      });

      const bug = response.data.bugs?.[0];
      if (!bug) {
        throw new Error("No bug returned from Zoho API");
      }

      return { title: bug.title, description: bug.description };
    } catch (error) {
      log.error("[Zoho] ✗ Failed to read bug");
      log.error("[Zoho] Error status:", error.response?.status);
      log.error("[Zoho] Error message:", error.message);

      throw new Error(`Failed to read Zoho bug: ${error.message}`, {
        cause: error,
      });
    }
  }

  /**
   * Delete a bug in a Zoho Projects project
   * Per official Zoho docs: uses REST API endpoint with DELETE
   * https://www.zoho.com/projects/help/rest-api/bugs-api.html
   */
  async deleteBug(
    accessToken: string,
    portalId: string,
    projectId: string,
    bugId: string
  ): Promise<void> {
    try {
      // Use REST API endpoint (not V3) as per Zoho official documentation
      const domain = new URL(this.accountsServer).hostname.replace(
        "accounts.",
        ""
      );
      const restApiBase = `https://projectsapi.${domain}/restapi`;
      const endpoint = `${restApiBase}/portal/${portalId}/projects/${projectId}/bugs/${bugId}/`;

      await axios.delete(endpoint, {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
        },
      });
    } catch (error) {
      log.error("[Zoho] ✗ Failed to delete bug");
      log.error("[Zoho] Error status:", error.response?.status);
      log.error(
        "[Zoho] Error data:",
        JSON.stringify(error.response?.data, null, 2)
      );
      log.error("[Zoho] Error message:", error.message);

      // Re-throw with clear error message
      throw new Error(
        `Failed to delete Zoho bug: ${error.response?.data?.error?.title || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Attach an image file to an existing bug, through Update Bug's `uploaddoc`
   * file field (https://www.zoho.com/projects/help/rest-api/bugs-api.html).
   * Not yet tried against a live Zoho portal, so callers treat a failure as
   * a warning: the bug itself already exists.
   */
  async attachFile(
    accessToken: string,
    portalId: string,
    projectId: string,
    bugId: string,
    filePath: string
  ): Promise<void> {
    const domain = new URL(this.accountsServer).hostname.replace(
      "accounts.",
      ""
    );
    const endpoint = `https://projectsapi.${domain}/restapi/portal/${portalId}/projects/${projectId}/bugs/${bugId}/`;
    const fileName = path.basename(filePath);
    const type = fileName.toLowerCase().endsWith(".png")
      ? "image/png"
      : "image/jpeg";

    const form = new FormData();
    form.append(
      "uploaddoc",
      new Blob([await fs.readFile(filePath)], { type }),
      fileName
    );

    try {
      await axios.post(endpoint, form, {
        headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
      });
    } catch (error) {
      log.error("[Zoho] ✗ Failed to attach file:", error.response?.status);
      throw new Error(
        `Failed to attach ${fileName}: ${error.response?.data?.error?.message || error.message}`,
        { cause: error }
      );
    }
  }

  /**
   * Create a bug in a Zoho Projects project
   * Per official Zoho docs: uses REST API endpoint with POST and form-encoded data
   * https://www.zoho.com/projects/help/rest-api/bugs-api.html
   */
  async createBug(
    accessToken: string,
    portalId: string,
    projectId: string,
    bug: { title: string; description?: string; imageUrl?: string }
  ): Promise<{ bugId: string; url: string }> {
    try {
      // Use REST API endpoint (not V3) as per Zoho official documentation
      const domain = new URL(this.accountsServer).hostname.replace(
        "accounts.",
        ""
      );
      const restApiBase = `https://projectsapi.${domain}/restapi`;
      const endpoint = `${restApiBase}/portal/${portalId}/projects/${projectId}/bugs/`;

      // Build description with image URL if provided
      // Zoho uses HTML, not Markdown
      let description = bug.description || "Screenshot captured from SnapFlow";
      if (bug.imageUrl) {
        description += `<br/><br/><strong>Screenshot:</strong><br/><img src="${bug.imageUrl}" style="max-width: 600px; max-height: 400px;" />`;
      }

      // Build form-encoded request body
      const bugData = new URLSearchParams({
        title: bug.title,
        description,
      });

      const response = await axios.post(endpoint, bugData.toString(), {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
      });

      // Extract bug ID from response
      // REST API returns bugs in an array: { bugs: [{ id_string, id, key, ... }] }
      const bugsArray = response.data.bugs || response.data.data || [];
      if (!Array.isArray(bugsArray) || bugsArray.length === 0) {
        log.error("[Zoho] No bugs in response:", response.data);
        throw new Error("No bug returned from Zoho API");
      }

      const createdBug = bugsArray[0];
      const bugId = createdBug.id_string || createdBug.id || createdBug.key;
      if (!bugId) {
        log.error("[Zoho] No bug ID in response:", createdBug);
        throw new Error("No bug ID returned from Zoho API");
      }

      // Get URL from API response - Zoho returns nested link objects
      let url =
        (createdBug as any).web?.url ||
        (createdBug as any).link?.url ||
        (createdBug as any).url ||
        (createdBug as any).html_url ||
        (createdBug as any).web_url;

      if (!url) {
        // Fallback: Construct bug URL with correct Zoho format and regional domain
        url = `https://projects.${domain}/portal/${portalId}#zp/issues/custom-view/${projectId}/list/issue-detail/${bugId}`;
        log.warn("[Zoho] URL not in response, using constructed URL:", url);
      }

      return { bugId, url };
    } catch (error) {
      log.error("[Zoho] ✗ Failed to create bug");
      log.error("[Zoho] Error status:", error.response?.status);
      log.error(
        "[Zoho] Error data (full):",
        JSON.stringify(error.response?.data, null, 2)
      );
      if (error.response?.data?.error?.details) {
        log.error(
          "[Zoho] Validation details:",
          JSON.stringify(error.response.data.error.details, null, 2)
        );
      }
      log.error("[Zoho] Error message:", error.message);

      let errorMsg = error.message;
      if (error.response?.data?.error?.details?.[0]) {
        const detail = error.response.data.error.details[0];
        errorMsg = `${detail.field}: ${detail.message}`;
      } else if (error.response?.data?.error?.title) {
        errorMsg = error.response.data.error.title;
      }

      throw new Error(`Failed to create Zoho bug: ${errorMsg}`, {
        cause: error,
      });
    }
  }
}

export const zohoService = new ZohoService();
