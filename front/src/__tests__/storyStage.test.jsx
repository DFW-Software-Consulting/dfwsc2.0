import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sceneLoaded = vi.hoisted(() => vi.fn());
const failLoad = vi.hoisted(() => ({ value: false }));

let listeners;

function mockEnvironment({ reduced = false, webgl = true, saveData, width = 1440 } = {}) {
  const state = { reduced };
  listeners = new Set();
  window.matchMedia = vi.fn((query) => ({
    get matches() {
      if (query.includes("prefers-reduced-motion")) return state.reduced;
      const min = query.match(/min-width:\s*(\d+)/);
      return min ? width >= Number(min[1]) : false;
    },
    media: query,
    addEventListener: (_type, fn) => query.includes("reduced") && listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
  }));
  window.requestIdleCallback = (cb) => {
    cb();
    return 1;
  };
  window.cancelIdleCallback = vi.fn();
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: saveData === undefined ? undefined : { saveData },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() =>
    webgl ? { getExtension: () => null } : null
  );
  return {
    async setReduced(value) {
      state.reduced = value;
      await act(async () => {
        for (const fn of listeners) fn({ matches: value });
      });
    },
  };
}

async function renderStage() {
  vi.doMock("../components/story/StoryScene.jsx", () => {
    sceneLoaded();
    if (failLoad.value) throw new Error("chunk failed");
    return {
      default: ({ onUnsupported }) => (
        <button type="button" data-testid="scene" onClick={onUnsupported} />
      ),
    };
  });
  const { default: StoryStage } = await import("../components/story/StoryStage.jsx");
  let utils;
  await act(async () => {
    utils = render(<StoryStage />);
  });
  await flush();
  return utils;
}

async function flush() {
  await act(async () => {
    await vi.runAllTimersAsync();
  });
}

const stage = (container) => container.querySelector("[data-scene]");

beforeEach(() => {
  vi.resetModules();
  sceneLoaded.mockClear();
  failLoad.value = false;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.doUnmock("../components/story/StoryScene.jsx");
  delete window.matchMedia;
  delete window.requestIdleCallback;
  delete window.cancelIdleCallback;
  delete navigator.connection;
});

describe("StoryStage", () => {
  it.each([
    ["desktop", 1440],
    ["tablet", 820],
    ["phone", 390],
  ])("loads the scene at %s width", async (_name, width) => {
    mockEnvironment({ width });
    const { container } = await renderStage();
    expect(stage(container)).toHaveAttribute("data-scene", "3d");
    expect(sceneLoaded).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["reduced motion", { reduced: true }],
    ["no WebGL", { webgl: false }],
    ["Save-Data", { saveData: true }],
  ])("keeps the static skyline and never requests the scene with %s", async (_name, env) => {
    mockEnvironment(env);
    const { container } = await renderStage();
    expect(stage(container)).toHaveAttribute("data-scene", "static");
    expect(container.querySelector(".story-skyline svg")).toBeInTheDocument();
    expect(sceneLoaded).not.toHaveBeenCalled();
  });

  it("marks the page as settled on the fallback so reserved space can close up", async () => {
    mockEnvironment({ webgl: false });
    const { container } = await renderStage();
    expect(stage(container)).toHaveAttribute("data-fallback", "true");
  });

  it("keeps the static skyline when the scene chunk fails to load", async () => {
    mockEnvironment();
    failLoad.value = true;
    const { container } = await renderStage();
    expect(sceneLoaded).toHaveBeenCalled();
    expect(stage(container)).toHaveAttribute("data-scene", "static");
    expect(stage(container)).toHaveAttribute("data-fallback", "true");
    expect(container.querySelector(".story-skyline svg")).toBeInTheDocument();
  });

  it("falls back when the running scene reports it is unsupported", async () => {
    mockEnvironment();
    const { container, getByTestId } = await renderStage();
    await act(async () => getByTestId("scene").click());
    expect(stage(container)).toHaveAttribute("data-scene", "static");
  });

  it("drops the scene when reduced motion turns on, and brings it back when off", async () => {
    const env = mockEnvironment();
    const { container } = await renderStage();
    await env.setReduced(true);
    await flush();
    expect(stage(container)).toHaveAttribute("data-scene", "static");
    expect(container.querySelector('[data-testid="scene"]')).toBeNull();
    await env.setReduced(false);
    await flush();
    expect(stage(container)).toHaveAttribute("data-scene", "3d");
  });

  it("is decorative and hidden from assistive tech", async () => {
    mockEnvironment({ reduced: true });
    const { container } = await renderStage();
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
});
