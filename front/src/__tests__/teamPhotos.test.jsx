import { beforeEach, describe, expect, it, vi } from "vitest";
import { teamMembers } from "../content/team.js";
import Team from "../pages/Team.jsx";
import { renderWithProviders } from "../test/renderWithProviders.jsx";

beforeEach(() => {
  window.scrollTo = vi.fn();
});

describe("team photos", () => {
  const photos = () => {
    const { container } = renderWithProviders(<Team />);
    return [...container.querySelectorAll(".studio-member-photo")];
  };

  it.each(teamMembers.map((member, index) => [member.name, member, index]))(
    "%s is responsive, reserves its box and keeps its alt text",
    (name, member, index) => {
      const frame = photos()[index];
      const img = frame.querySelector("img");
      // A linked photo takes its name from the link, so its alt stays empty.
      expect(img.getAttribute("alt")).toBe(member.linkedin ? "" : name);
      expect(img.getAttribute("srcset")).toMatch(/ \d+w/);
      expect(img.getAttribute("sizes")).toBeTruthy();
      expect(Number(img.getAttribute("width"))).toBeGreaterThan(0);
      expect(Number(img.getAttribute("height"))).toBeGreaterThan(0);
      for (const source of frame.querySelectorAll("source")) {
        for (const attribute of ["srcset", "sizes", "width", "height", "media"]) {
          expect(source.getAttribute(attribute), attribute).toBeTruthy();
        }
      }
    }
  );
});
