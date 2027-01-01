import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMotionAllowed } from "../components/motion/useMotionAllowed.js";
import { STRIPS, stripFrames } from "../components/padTurn.js";
import Home from "../pages/Home.jsx";
import { renderWithProviders } from "../test/renderWithProviders.jsx";

// The workspace card on Home: a spiral-bound pad whose pages turn when a tab is picked.
vi.mock("../components/motion/useMotionAllowed.js", () => ({ useMotionAllowed: vi.fn() }));

const LONGEST_TURN = 2000;
const tabs = () => within(screen.getByRole("group", { name: "Workflow examples" }));
const tab = (name) => tabs().getByRole("button", { name });
const title = (name) => screen.queryByRole("heading", { name });
const leaves = () => [...document.querySelectorAll("[data-pad-leaf]")];
const turning = () => leaves().map((leaf) => leaf.dataset.padLeaf);
const wait = (ms) => act(() => vi.advanceTimersByTime(ms));
// The turning pages are a small chunk of their own, fetched once the page is up.
const renderHome = async () => {
  const view = renderWithProviders(<Home />);
  await act(() => import("../components/PadPages.jsx"));
  return view;
};

describe("workspace pad", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useMotionAllowed.mockReturnValue(true);
    // jsdom has no Web Animations; the pad only turns pages where they exist.
    Element.prototype.animate = vi.fn(() => ({ cancel: vi.fn() }));
  });
  afterEach(() => {
    vi.useRealTimers();
    delete Element.prototype.animate;
  });

  it("shows the new tab at once and turns one decorative page, gone afterwards", async () => {
    await renderHome();
    expect(leaves()).toHaveLength(0);
    fireEvent.click(tab("Invoices"));
    expect(tab("Invoices")).toHaveAttribute("aria-pressed", "true");
    expect(tab("Client requests")).toHaveAttribute("aria-pressed", "false");
    expect(title("Less chasing. More clarity.")).toBeInTheDocument();
    expect(turning()).toEqual(["forward"]);
    wait(LONGEST_TURN);
    expect(leaves()).toHaveLength(0);
    expect(title("Less chasing. More clarity.")).toBeInTheDocument();
  });

  it("keeps the turning pages away from assistive tech and the keyboard", async () => {
    await renderHome();
    const button = tab("AI workflows");
    button.focus();
    fireEvent.click(button);
    expect(leaves().length).toBeGreaterThan(0);
    for (const leaf of leaves()) {
      const hidden = leaf.closest("[aria-hidden='true']");
      expect(hidden).not.toBeNull();
      expect(hidden).toHaveAttribute("inert");
    }
    expect(document.querySelectorAll(".studio-hero [aria-live]")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Invoices" })).toHaveLength(1);
    expect(title("A clearer path from request to done.")).toBeNull();
    // The live card is the same element throughout, so focus never moves.
    expect(tab("AI workflows")).toBe(button);
    expect(document.activeElement).toBe(button);
    wait(LONGEST_TURN);
    expect(document.activeElement).toBe(button);
  });

  it("turns as many pages as tabs were skipped, and turns them back for an earlier tab", async () => {
    await renderHome();
    fireEvent.click(tab("AI workflows"));
    expect(turning()).toEqual(["forward", "forward", "forward"]);
    wait(LONGEST_TURN);
    fireEvent.click(tab("Invoices"));
    expect(turning()).toEqual(["back", "back"]);
    expect(title("Less chasing. More clarity.")).toBeInTheDocument();
    wait(LONGEST_TURN);
    expect(leaves()).toHaveLength(0);
  });

  it("settles a running turn when another tab is picked, and leaves nothing behind", async () => {
    await renderHome();
    fireEvent.click(tab("AI workflows"));
    wait(150);
    fireEvent.click(tab("Daily operations"));
    expect(turning()).toEqual(["back"]);
    wait(150);
    fireEvent.click(tab("Client requests"));
    expect(turning()).toEqual(["back", "back"]);
    expect(tab("Client requests")).toHaveAttribute("aria-pressed", "true");
    expect(title("A clearer path from request to done.")).toBeInTheDocument();
    wait(LONGEST_TURN);
    expect(leaves()).toHaveLength(0);
    expect(title("A clearer path from request to done.")).toBeInTheDocument();
  });

  it("does nothing when the open tab is picked again", async () => {
    await renderHome();
    fireEvent.click(tab("Client requests"));
    expect(leaves()).toHaveLength(0);
    fireEvent.click(tab("Invoices"));
    wait(100);
    const [leaf] = leaves();
    fireEvent.click(tab("Invoices"));
    expect(leaves()).toEqual([leaf]);
  });

  it("just changes the content under reduced motion, still bound with wire", async () => {
    useMotionAllowed.mockReturnValue(false);
    await renderHome();
    fireEvent.click(tab("Invoices"));
    expect(leaves()).toHaveLength(0);
    expect(title("Less chasing. More clarity.")).toBeInTheDocument();
    expect(document.querySelector(".pad-coils")).toHaveAttribute("aria-hidden", "true");
  });

  it("just changes the content in a browser without Web Animations", async () => {
    delete Element.prototype.animate;
    await renderHome();
    fireEvent.click(tab("Invoices"));
    expect(leaves()).toHaveLength(0);
    expect(title("Less chasing. More clarity.")).toBeInTheDocument();
  });

  it("changes the content before the turning pages have arrived", () => {
    renderWithProviders(<Home />);
    fireEvent.click(tab("Invoices"));
    expect(leaves()).toHaveLength(0);
    expect(title("Less chasing. More clarity.")).toBeInTheDocument();
  });

  it("stops its timer when the page is left in the middle of a turn", async () => {
    const { unmount } = await renderHome();
    const before = vi.getTimerCount();
    fireEvent.click(tab("Invoices"));
    expect(vi.getTimerCount()).toBeGreaterThan(before);
    unmount();
    expect(() => vi.advanceTimersByTime(LONGEST_TURN)).not.toThrow();
    expect(document.querySelectorAll("[data-pad-leaf]")).toHaveLength(0);
  });
});

// Angle of each strip against the pad, per keyframe: strips are nested, so their turns add up.
const angles = (direction) => {
  const turns = Array.from({ length: STRIPS }, (_, i) =>
    stripFrames(i, direction).strip.map((frame) => Number.parseFloat(frame.transform.slice(8)))
  );
  return turns.map((_, i) =>
    turns[0].map((__, k) => turns.slice(0, i + 1).reduce((sum, strip) => sum + strip[k], 0))
  );
};

describe("page turn", () => {
  it("never fades the page itself: it is paper, not glass", () => {
    for (const direction of ["forward", "back"]) {
      for (let i = 0; i < STRIPS; i += 1) {
        const { strip } = stripFrames(i, direction);
        expect(strip.length).toBeGreaterThan(1);
        for (const frame of strip) expect(frame).not.toHaveProperty("opacity");
      }
    }
  });

  it("takes every strip from flat, over the wire, to behind the pad, and back again", () => {
    // 90 points at the reader, 180 stands above the pad, 270 points straight away behind it.
    // The eye sits a little below the wire, so a page is only out of sight from about 265 on.
    for (const strip of angles("forward")) {
      expect(strip[0]).toBeCloseTo(0, 1);
      expect(strip.at(-1)).toBeGreaterThanOrEqual(268);
      expect(strip.at(-1)).toBeLessThan(300);
    }
    for (const strip of angles("back")) {
      expect(strip[0]).toBeGreaterThanOrEqual(268);
      expect(strip.at(-1)).toBeCloseTo(0, 1);
    }
  });
});
