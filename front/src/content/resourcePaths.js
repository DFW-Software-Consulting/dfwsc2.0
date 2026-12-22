// The only facts about the resource directory every page needs. The catalog itself
// (content/resources.js) ships with the /resources chunk.
export const RESOURCE_INDEX = "/resources";

/** Matches the "/resources/*" route: case-sensitive, like the route. */
export const isResourcePath = (pathname) =>
  pathname === RESOURCE_INDEX || pathname.startsWith(`${RESOURCE_INDEX}/`);
