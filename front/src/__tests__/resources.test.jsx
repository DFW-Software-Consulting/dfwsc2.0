import { act, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sortResourceList } from "../content/resources.js";
import Resources from "../pages/Resources.jsx";
import Seo from "../seo/Seo.jsx";

function LocationProbe() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <p data-testid="location">
        {pathname}
        {search}
      </p>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
    </div>
  );
}

function open(...paths) {
  render(
    <MemoryRouter initialEntries={paths}>
      <Seo />
      <Resources />
      <LocationProbe />
    </MemoryRouter>
  );
}

const results = () => within(screen.getByRole("region", { name: "Find a resource" }));

beforeEach(() => {
  document.head.innerHTML = "";
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

describe("developer resource directory", () => {
  it("combines search, category and topic while writing a shareable URL", async () => {
    const user = userEvent.setup();
    open("/resources");
    const search = screen.getByRole("searchbox", { name: "Search resources" });
    await user.type(search, "SQL extension");
    await user.tab();
    const category = screen.getByRole("combobox", { name: "Category" });
    expect(category).toHaveFocus();
    await user.selectOptions(category, "databases");
    await user.selectOptions(screen.getByRole("combobox", { name: "Topic" }), "SQL");
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "verified");
    expect(results().getByRole("status")).toHaveTextContent(/^1 resource$/);
    expect(results().getByRole("link", { name: "pgvector" })).toHaveAttribute(
      "href",
      "/resources/tool/pgvector"
    );
    const url = new URL(screen.getByTestId("location").textContent, "https://dfwsc.com");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "SQL extension",
      category: "databases",
      tag: "SQL",
      sort: "verified",
    });

    await user.selectOptions(screen.getByRole("combobox", { name: "Topic" }), "Web");
    expect(results().getByRole("status")).toHaveTextContent("No matching resources.");
    expect(results().queryByRole("link", { name: "pgvector" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(search).toHaveValue("");
    expect(results().getByRole("link", { name: "Playwright" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/resources$/);
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("preserves a middle edit immediately and restores the query after Clear and Back", async () => {
    const user = userEvent.setup();
    open("/resources?q=keycloak", "/resources?q=pgector");
    const search = screen.getByRole("searchbox", { name: "Search resources" });
    await user.click(search);

    // Simulate the browser inserting "v" at index 2 before dispatching the input event.
    const edit = createEvent.input(search, { target: { value: "pgvector" } });
    search.setSelectionRange(3, 3);
    await act(async () => {
      fireEvent(search, edit);
      expect(search).toHaveValue("pgvector");
      expect(search.selectionStart).toBe(3);
      expect(search.selectionEnd).toBe(3);
    });
    expect(search.selectionStart).toBe(3);
    expect(screen.getByTestId("location")).toHaveTextContent("/resources?q=pgvector");
    expect(results().getByRole("link", { name: "pgvector" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(search).toHaveValue("");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/resources$/);

    const back = screen.getByRole("button", { name: "Back" });
    await user.click(back);
    expect(search).toHaveValue("pgvector");
    expect(screen.getByTestId("location")).toHaveTextContent("/resources?q=pgvector");
    await user.click(back);
    expect(search).toHaveValue("keycloak");
    expect(screen.getByTestId("location")).toHaveTextContent("/resources?q=keycloak");
    expect(results().getByRole("link", { name: "Keycloak" })).toBeInTheDocument();
  });

  it.each(["Let's Encrypt", "Let’s Encrypt"])(
    "finds Let’s Encrypt when typing %s",
    async (query) => {
      const user = userEvent.setup();
      open("/resources");
      await user.type(screen.getByRole("searchbox", { name: "Search resources" }), query);
      expect(results().getByRole("status")).toHaveTextContent(/^1 resource$/);
      expect(results().getByRole("link", { name: "Let’s Encrypt" })).toHaveAttribute(
        "href",
        "/resources/tool/lets-encrypt"
      );
    }
  );

  it("restores a shared query and its noindex policy after visiting an indexable tool", async () => {
    const user = userEvent.setup();
    open("/resources?category=databases&tag=SQL&sort=newest");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("databases");
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("newest");
    expect(results().getByRole("status")).toHaveTextContent(/^3 resources$/);
    expect(document.querySelector('meta[name="robots"]').content).toBe("noindex,follow");
    expect(document.querySelector('link[rel="canonical"]').href).toBe(
      "https://dfwsc.com/resources"
    );

    await user.click(results().getByRole("link", { name: "PostgreSQL" }));
    expect(screen.getByRole("heading", { level: 1, name: "PostgreSQL" })).toBeInTheDocument();
    const breadcrumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(breadcrumbs.getByRole("link", { name: "Databases" })).toHaveAttribute(
      "href",
      "/resources/category/databases"
    );
    expect(breadcrumbs.getByText("PostgreSQL")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /sql, transactions, extensibility/i })).toHaveAttribute(
      "href",
      "https://www.postgresql.org/about/"
    );
    expect(
      within(screen.getByRole("region", { name: "Related resources" })).getByRole("link", {
        name: "pgvector",
      })
    ).toBeInTheDocument();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.querySelector('meta[property="og:url"]').content).toBe(
      "https://dfwsc.com/resources/tool/postgresql"
    );
    const graph = JSON.parse(
      document.querySelector('script[type="application/ld+json"]').textContent
    )["@graph"];
    expect(graph.find((node) => node["@type"] === "WebPage").about.url).toBe(
      "https://www.postgresql.org/"
    );

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("combobox", { name: "Topic" })).toHaveValue("SQL");
    expect(results().getByRole("status")).toHaveTextContent(/^3 resources$/);
    expect(document.querySelector('meta[name="robots"]').content).toBe("noindex,follow");
    expect(document.querySelector('script[type="application/ld+json"]')).toBeNull();
  });

  it("browses a category including tools cross-listed from a different primary category", async () => {
    const user = userEvent.setup();
    open("/resources");
    const categories = within(screen.getByRole("navigation", { name: "Browse by category" }));
    expect(categories.getAllByRole("link")).toHaveLength(28);
    await user.click(categories.getByRole("link", { name: "Authentication and Authorization" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Authentication and Authorization" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Keycloak" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Supabase" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Plausible Analytics" })).not.toBeInTheDocument();
  });

  it("ignores invalid facet and sort values without losing a valid search query", () => {
    open("/resources?q=keycloak&category=missing&tag=unknown&sort=toString");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Topic" })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("name");
    expect(results().getByRole("status")).toHaveTextContent(/^1 resource$/);
    expect(results().getByRole("link", { name: "Keycloak" })).toBeInTheDocument();
  });
});

it.each([
  ["postgresql", "https://www.postgresql.org/docs/", "https://www.postgresql.org/about/"],
  ["git", "https://git-scm.com/docs", "https://git-scm.com/about"],
])("shows official documentation separately from About provenance for %s", (tool, docs, source) => {
  open(`/resources/tool/${tool}`);
  const links = within(screen.getByRole("region", { name: "Where to start" }));
  const sources = within(screen.getByRole("region", { name: "Sources" }));
  expect(sources.getByRole("link")).toHaveAttribute("href", source);
  expect(links.getByRole("link", { name: "Documentation" })).toHaveAttribute("href", docs);
});

it("sorts by the requested date rather than conflating additions with source reviews", () => {
  const tools = [
    { name: "Aster", addedAt: "2026-12-01", verifiedAt: "2026-12-03" },
    { name: "Birch", addedAt: "2026-12-02", verifiedAt: "2026-12-02" },
    { name: "Cedar", addedAt: "2026-12-02" },
  ];
  expect(sortResourceList(tools, "newest").map(({ name }) => name)).toEqual([
    "Birch",
    "Cedar",
    "Aster",
  ]);
  expect(sortResourceList(tools, "verified").map(({ name }) => name)).toEqual([
    "Aster",
    "Birch",
    "Cedar",
  ]);
});
