import type { Issue } from "../types";

export type SnapTypeFilter = "all" | "screenshot" | "session";
export type SnapStatusFilter = "all" | "github" | "zoho";
export type SnapSortBy = "date" | "name";
export type SnapSortOrder = "asc" | "desc";

export interface SnapLibraryView {
  type: SnapTypeFilter;
  status: SnapStatusFilter;
  search: string;
  tags: string[];
  sortBy: SnapSortBy;
  sortOrder: SnapSortOrder;
}

// A Snap is a Session if type says so, or (for rows created before the
// type field was fixed to distinguish them) if sessionData is present.
export const isSessionSnap = (issue: Issue): boolean =>
  issue.type === "session" || !!issue.sessionData;

function matchesSearch(issue: Issue, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [issue.title, issue.description, issue.id, ...(issue.tags ?? [])]
    .filter((text): text is string => typeof text === "string")
    .some((text) => text.toLowerCase().includes(needle));
}

export function filterAndSortSnaps(
  issues: Issue[],
  view: SnapLibraryView
): Issue[] {
  const filtered = issues.filter((issue) => {
    const isSession = isSessionSnap(issue);
    const matchesType =
      view.type === "all" ||
      (view.type === "session" && isSession) ||
      (view.type === "screenshot" && !isSession);
    const matchesStatus =
      view.status === "all" ||
      !!issue.syncedTo?.some((s) => s.platform === view.status);
    const matchesTags =
      view.tags.length === 0 ||
      view.tags.some((tag) => issue.tags?.includes(tag));
    return (
      matchesType &&
      matchesStatus &&
      matchesTags &&
      matchesSearch(issue, view.search)
    );
  });

  const direction = view.sortOrder === "asc" ? 1 : -1;
  return filtered.sort((a, b) => {
    if (view.sortBy === "date") {
      return (
        direction *
        (new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      );
    }
    return (
      direction *
      (a.title ?? "").toLowerCase().localeCompare((b.title ?? "").toLowerCase())
    );
  });
}

/**
 * The page to show: the requested one, or the last page when snaps removed
 * since then have made it run past the end.
 */
export function visiblePage(
  requested: number,
  itemCount: number,
  perPage: number
): number {
  const lastPage = Math.max(1, Math.ceil(itemCount / perPage));
  return Math.min(Math.max(1, requested), lastPage);
}
