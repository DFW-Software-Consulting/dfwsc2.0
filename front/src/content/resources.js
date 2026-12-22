import { resourceCategories } from "./resourceCategories.js";
import { resourceEntries } from "./resourceEntries.js";
import { RESOURCE_INDEX } from "./resourcePaths.js";

export { RESOURCE_INDEX, resourceCategories };
export const categoryPath = (slug) => `${RESOURCE_INDEX}/category/${slug}`;
export const toolPath = (slug) => `${RESOURCE_INDEX}/tool/${slug}`;

const byName = (a, b) => a.name.localeCompare(b.name, "en");
const byDate = (key) => (a, b) => (b[key] ?? "").localeCompare(a[key] ?? "", "en") || byName(a, b);
const SORTS = new Map([
  ["name", byName],
  ["newest", byDate("addedAt")],
  ["verified", byDate("verifiedAt")],
]);

/** Sort a caller-owned list. Missing dates sort last; ties use alphabetical order. */
export const sortResourceList = (list, sort) => list.sort(SORTS.get(sort));

export const resources = sortResourceList(
  resourceEntries.filter(({ status }) => status === "published"),
  "name"
);
export const featuredResources = resources.filter(({ featured }) => featured);
export const recentResources = sortResourceList(resources.slice(), "newest").slice(0, 3);
export const resourceTags = [...new Set(resources.flatMap(({ tags }) => tags))].sort();
export const categoriesBySlug = new Map(
  resourceCategories.map((category) => [category.slug, category])
);

export const resourceCategorySlugs = ({ category, additionalCategories }) => [
  category,
  ...additionalCategories,
];
const toolCategories = new Map(resources.map((tool) => [tool.id, resourceCategorySlugs(tool)]));
export const resourcesByCategory = new Map(
  resourceCategories.map(({ slug }) => [
    slug,
    resources.filter((tool) => toolCategories.get(tool.id).includes(slug)),
  ])
);

export const resourcePages = new Map([
  [
    RESOURCE_INDEX,
    {
      kind: "directory",
      name: "Developer Resources",
      description:
        "Browse a curated directory of developer tools, APIs and platforms. Filter by topic, read practical starting points, and find the official documentation.",
      indexable: true,
    },
  ],
  ...resourceCategories.map((category) => [
    categoryPath(category.slug),
    {
      ...category,
      kind: "category",
      indexable: resourcesByCategory.get(category.slug).length > 0,
    },
  ]),
  ...resources.map((resource) => [
    toolPath(resource.slug),
    { ...resource, kind: "tool", indexable: true },
  ]),
]);

export function resourceBreadcrumbs(path, page) {
  const crumbs = [{ name: "Home", path: "/" }];
  if (page.kind !== "directory") crumbs.push({ name: "Developer Resources", path: RESOURCE_INDEX });
  if (page.kind === "tool") {
    crumbs.push({
      name: categoriesBySlug.get(page.category).name,
      path: categoryPath(page.category),
    });
  }
  crumbs.push({ name: page.name, path });
  return crumbs;
}

const normalizeSearchText = (text) => text.toLowerCase().replace(/[‘’]/g, "'");

const searchText = new Map(
  resources.map((tool) => [
    tool.id,
    normalizeSearchText(
      [
        tool.name,
        tool.description,
        ...tool.tags,
        ...toolCategories.get(tool.id).map((slug) => categoriesBySlug.get(slug).name),
      ].join(" ")
    ),
  ])
);

export function searchResources(params) {
  const query = params.get("q") ?? "";
  const category = params.get("category") ?? "";
  const tag = params.get("tag") ?? "";
  const sort = params.get("sort") ?? "name";
  const filters = {
    query,
    category: categoriesBySlug.has(category) ? category : "",
    tag: resourceTags.includes(tag) ? tag : "",
    sort: SORTS.has(sort) ? sort : "name",
  };
  const terms = normalizeSearchText(query).trim().split(/\s+/).filter(Boolean);
  const active =
    terms.length > 0 || filters.category !== "" || filters.tag !== "" || filters.sort !== "name";
  if (!active) return { filters, results: resources, active };

  const candidates = filters.category ? resourcesByCategory.get(filters.category) : resources;
  const results = candidates.filter(
    (tool) =>
      (!filters.tag || tool.tags.includes(filters.tag)) &&
      terms.every((term) => searchText.get(tool.id).includes(term))
  );
  if (filters.sort !== "name") sortResourceList(results, filters.sort);
  return { filters, results, active };
}

export function relatedResources(tool) {
  const categories = toolCategories.get(tool.id);
  return resources
    .filter(({ id }) => id !== tool.id)
    .map((candidate) => ({
      candidate,
      score:
        toolCategories.get(candidate.id).filter((slug) => categories.includes(slug)).length * 2 +
        candidate.tags.filter((tag) => tool.tags.includes(tag)).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ candidate }) => candidate);
}
