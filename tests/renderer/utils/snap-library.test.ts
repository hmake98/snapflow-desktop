import { describe, expect, it } from "vitest";
import type { Issue } from "../../../renderer/types";
import {
  filterAndSortSnaps,
  type SnapLibraryView,
  visiblePage,
} from "../../../renderer/utils/snap-library";

const snap = (fields: Partial<Issue>) =>
  ({
    type: "screenshot",
    syncStatus: "local",
    userId: "u",
    filePath: "",
    ...fields,
  }) as Issue;

const library = [
  snap({ id: "SF-1", title: "Alpha", timestamp: "2026-01-01T00:00:00Z" }),
  snap({
    id: "SF-2",
    title: "Zulu",
    description: "Checkout button overlaps the footer",
    timestamp: "2026-03-01T00:00:00Z",
  }),
  snap({
    id: "SF-3",
    title: "Mike",
    tags: ["payments"],
    timestamp: "2026-02-01T00:00:00Z",
  }),
];

const view = (fields: Partial<SnapLibraryView> = {}): SnapLibraryView => ({
  type: "all",
  status: "all",
  search: "",
  tags: [],
  sortBy: "date",
  sortOrder: "desc",
  ...fields,
});

const ids = (issues: Issue[]) => issues.map((i) => i.id);

describe("filterAndSortSnaps", () => {
  it("finds snaps by description and by tag", () => {
    expect(
      ids(filterAndSortSnaps(library, view({ search: "footer" })))
    ).toEqual(["SF-2"]);
    expect(
      ids(filterAndSortSnaps(library, view({ search: "PAYMENTS" })))
    ).toEqual(["SF-3"]);
  });

  it("still finds snaps by title and ID", () => {
    expect(ids(filterAndSortSnaps(library, view({ search: "alp" })))).toEqual([
      "SF-1",
    ]);
    expect(ids(filterAndSortSnaps(library, view({ search: "sf-3" })))).toEqual([
      "SF-3",
    ]);
  });

  it("sorts by date and by name in either direction", () => {
    expect(ids(filterAndSortSnaps(library, view()))).toEqual([
      "SF-2",
      "SF-3",
      "SF-1",
    ]);
    expect(
      ids(
        filterAndSortSnaps(library, view({ sortBy: "name", sortOrder: "asc" }))
      )
    ).toEqual(["SF-1", "SF-3", "SF-2"]);
  });

  it("tolerates a snap without a title", () => {
    const untitled = snap({ id: "SF-9", timestamp: "2026-04-01T00:00:00Z" });
    delete (untitled as Partial<Issue>).title;

    expect(
      ids(
        filterAndSortSnaps(
          [...library, untitled],
          view({ sortBy: "name", search: "s" })
        )
      )
    ).toContain("SF-9");
  });

  it("filters by type, tracker and tag", () => {
    const session = snap({
      id: "SF-4",
      title: "Session",
      type: "session",
      timestamp: "2026-05-01T00:00:00Z",
      syncedTo: [{ platform: "github" } as never],
    });
    const all = [...library, session];

    expect(ids(filterAndSortSnaps(all, view({ type: "session" })))).toEqual([
      "SF-4",
    ]);
    expect(ids(filterAndSortSnaps(all, view({ status: "github" })))).toEqual([
      "SF-4",
    ]);
    expect(ids(filterAndSortSnaps(all, view({ tags: ["payments"] })))).toEqual([
      "SF-3",
    ]);
  });
});

describe("the library page shown", () => {
  it("moves back when deleting emptied the last page", () => {
    expect(visiblePage(3, 24, 12)).toBe(2);
    expect(visiblePage(2, 0, 12)).toBe(1);
  });

  it("stays on a page that still has snaps", () => {
    expect(visiblePage(2, 13, 12)).toBe(2);
    expect(visiblePage(1, 5, 12)).toBe(1);
  });
});
