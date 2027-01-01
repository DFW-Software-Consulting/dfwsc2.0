import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import Home from "../pages/Home.jsx";
import { renderWithProviders } from "../test/renderWithProviders.jsx";
import { handlePreloadError } from "../utils/preloadRecovery.js";

// The turning pages are decoration: if their chunk is gone, the tabs swap the content and
// the page is not reloaded.
const seen = vi.hoisted(() => ({ event: null }));

vi.mock("../components/motion/useMotionAllowed.js", () => ({ useMotionAllowed: () => true }));
// What Vite does when a chunk fails: raise vite:preloadError, then reject the import.
vi.mock("../components/PadPages.jsx", () => {
  const error = new TypeError("Failed to fetch dynamically imported module: /assets/PadPages-a.js");
  seen.event = Object.assign(new Event("vite:preloadError", { cancelable: true }), {
    payload: error,
  });
  handlePreloadError(seen.event);
  throw error;
});

describe("workspace pad without its turning pages", () => {
  it("does not start a reload, and still changes the content", async () => {
    vi.stubGlobal("location", { ...window.location, reload: vi.fn() });
    Element.prototype.animate = vi.fn(() => ({ cancel: vi.fn() }));
    sessionStorage.clear();
    renderWithProviders(<Home />);
    await vi.waitFor(() => expect(seen.event).not.toBeNull());
    await act(async () => {});
    expect(seen.event.defaultPrevented).toBe(false);
    expect(sessionStorage.getItem("preload-reloaded-at")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Invoices" }));
    expect(
      screen.getByRole("heading", { name: "Less chasing. More clarity." })
    ).toBeInTheDocument();
    expect(document.querySelectorAll("[data-pad-leaf]")).toHaveLength(0);
    delete Element.prototype.animate;
    vi.unstubAllGlobals();
  });
});
