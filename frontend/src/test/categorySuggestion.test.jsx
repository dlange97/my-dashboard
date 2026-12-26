import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ApiError } from "../api/api";
import AddProductBar from "../components/shoppinglist/AddProductBar";
import ProductFields from "../components/shoppinglist/ProductFields";
import { QueryWrapper, createTestQueryClient } from "./utils/queryClient";
import { getSuggestPausedUntil, resetSuggestPause } from "../utils/suggestPause";
import { axeComponent } from "./utils/axe";

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: { suggestCategory: vi.fn() },
  authMock: { permissions: ["shopping.view", "shopping.manage"] },
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "me", instanceId: 1 }, hasPermission: (p) => authMock.permissions.includes(p) }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const answer = (category, confidence = "high", source = "dictionary") => ({ category, confidence, source });

async function tick(ms) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// Advance time, then let TanStack Query's own zero-delay scheduling run.
async function settle(ms) {
  await tick(ms);
  await tick(5);
}

function setup(onAdd = vi.fn().mockResolvedValue(undefined)) {
  const view = render(
    <QueryWrapper>
      <AddProductBar onAdd={onAdd} />
    </QueryWrapper>,
  );
  return { onAdd, ...view, name: screen.getByLabelText("Product name"), category: screen.getByLabelText("Category") };
}
const type = (input, value) => fireEvent.change(input, { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetSuggestPause();
  authMock.permissions = ["shopping.view", "shopping.manage"];
  apiMock.suggestCategory.mockResolvedValue(answer("dairy"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("category suggestion in the product form", () => {
  it("waits 400 ms after the last keystroke and needs at least 2 characters", async () => {
    const { name } = setup();
    type(name, "m");
    await tick(2000);
    expect(apiMock.suggestCategory).not.toHaveBeenCalled();

    type(name, "mle");
    await tick(300);
    type(name, "mleko");
    await tick(399);
    expect(apiMock.suggestCategory).not.toHaveBeenCalled();
    await tick(1);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
    expect(apiMock.suggestCategory).toHaveBeenCalledWith("mleko", expect.any(AbortSignal));
  });

  it("fills the category, marks it as a suggestion and announces it", async () => {
    const { name, category } = setup();
    type(name, "mleko");
    await settle(400);
    expect(category).toHaveValue("dairy");
    expect(screen.getByText(/^Suggestion: category chosen automatically/)).toBeInTheDocument();
    expect(category).toHaveAccessibleDescription(/Suggestion/);
    expect(screen.getByRole("status")).toHaveTextContent("Suggested category: Dairy.");
  });

  it("uses a softer text when the confidence is low", async () => {
    apiMock.suggestCategory.mockResolvedValue(answer("snacks", "low"));
    const { name, category } = setup();
    type(name, "orzechy");
    await settle(400);
    expect(category).toHaveValue("snacks");
    expect(screen.getByText("Suggestion (not sure): please check the category.")).toBeInTheDocument();
  });

  it("clears a suggested category when the next name has no suggestion", async () => {
    const { name, category } = setup();
    type(name, "mleko");
    await settle(400);
    expect(category).toHaveValue("dairy");
    apiMock.suggestCategory.mockResolvedValue(answer(null, "low", "none"));
    type(name, "xyzzy");
    await settle(400);
    expect(category).toHaveValue("");
    expect(screen.queryByText(/Suggestion/)).not.toBeInTheDocument();
  });

  it("keeps a manual choice: later suggestions neither overwrite it nor are requested", async () => {
    let resolve;
    apiMock.suggestCategory.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const { name, category } = setup();
    type(name, "mleko");
    await settle(400);
    fireEvent.change(category, { target: { value: "meat" } }); // chosen while the request is in flight
    await act(async () => resolve(answer("dairy")));
    expect(category).toHaveValue("meat");
    expect(screen.queryByText(/Suggestion/)).not.toBeInTheDocument();

    type(name, "ser żółty");
    await tick(1000);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
    expect(category).toHaveValue("meat");
  });

  it("treats an explicit choice of Other as manual too", async () => {
    const { name, category } = setup();
    fireEvent.change(category, { target: { value: "" } });
    type(name, "mleko");
    await tick(1000);
    expect(apiMock.suggestCategory).not.toHaveBeenCalled();
    expect(category).toHaveValue("");
  });

  it("submits the key, null for Other, and resets the form state for the next product", async () => {
    const { name, category, onAdd } = setup();
    type(name, "mleko");
    await settle(400);
    await act(async () => {
      fireEvent.submit(name.closest("form"));
    });
    expect(onAdd).toHaveBeenLastCalledWith({ name: "mleko", qty: 1, weight: "szt", category: "dairy" });

    expect(category).toHaveValue("");
    apiMock.suggestCategory.mockResolvedValue(answer(null, "low", "none"));
    type(name, "zeszyt");
    await settle(400);
    await act(async () => {
      fireEvent.submit(name.closest("form"));
    });
    expect(onAdd.mock.lastCall[0].category).toBeNull();
  });

  it("aborts the previous request when the name changes", async () => {
    const signals = [];
    apiMock.suggestCategory.mockImplementation((_name, signal) => {
      signals.push(signal);
      return new Promise(() => {});
    });
    const { name } = setup();
    type(name, "mleko");
    await settle(400);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);
    type(name, "mleko UHT");
    await settle(400);
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });

  it("caches the result per normalized name", async () => {
    const { name } = setup();
    type(name, "Mleko");
    await settle(400);
    type(name, "");
    await settle(400);
    type(name, "  mleko ");
    await settle(400);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Category")).toHaveValue("dairy");
  });

  it("does not call the endpoint without shopping.manage", async () => {
    authMock.permissions = ["shopping.view"];
    const { name } = setup();
    type(name, "mleko");
    await tick(2000);
    expect(apiMock.suggestCategory).not.toHaveBeenCalled();
  });

  it("does not request a hint for an unchanged name in the editor, but does after a change", async () => {
    const Editor = () => {
      const [value, setValue] = React.useState({ name: "Mleko", qty: 1, weight: "szt", category: "", categoryManual: false });
      return <ProductFields value={value} onChange={setValue} idPrefix="edit" baselineName="Mleko" />;
    };
    render(
      <QueryWrapper>
        <Editor />
      </QueryWrapper>,
    );
    await tick(2000);
    expect(apiMock.suggestCategory).not.toHaveBeenCalled();
    type(screen.getByLabelText("Product name"), "Kefir");
    await settle(400);
    expect(apiMock.suggestCategory).toHaveBeenCalledWith("kefir", expect.any(AbortSignal));
  });

  it("429: says so in a live region, stops asking, and the product can still be added", async () => {
    apiMock.suggestCategory.mockRejectedValue(new ApiError({ status: 429, code: "rate_limited", message: "Too many", retryAfter: 20 }));
    const { name, onAdd } = setup();
    type(name, "mleko");
    await settle(400);
    expect(screen.getByRole("status")).toHaveTextContent("Category suggestions are paused for a moment.");

    type(name, "ser");
    await tick(5000);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.submit(name.closest("form"));
    });
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ name: "ser", category: null }));

    type(name, "jogurt");
    await tick(20_000); // pause is over: asking resumes
    await tick(5);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(2);
    expect(apiMock.suggestCategory).toHaveBeenLastCalledWith("jogurt", expect.any(AbortSignal));
  });

  describe("429 pause outlives the form (F-4)", () => {
    const limited = (retryAfter) => new ApiError({ status: 429, code: "rate_limited", message: "Too many", retryAfter });
    const mount = (client) =>
      render(
        <QueryWrapper client={client}>
          <AddProductBar onAdd={vi.fn()} />
        </QueryWrapper>,
      );

    it("is still in force after the form is closed and reopened", async () => {
      apiMock.suggestCategory.mockRejectedValueOnce(limited(20));
      const client = createTestQueryClient();
      const first = mount(client);
      type(screen.getByLabelText("Product name"), "mleko");
      await settle(400);
      expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
      first.unmount();

      mount(client);
      type(screen.getByLabelText("Product name"), "ser");
      await settle(5000);
      expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("status")).toHaveTextContent("Category suggestions are paused for a moment.");

      await settle(16_000); // 20 s since the 429: asking resumes
      expect(apiMock.suggestCategory).toHaveBeenCalledTimes(2);
      expect(apiMock.suggestCategory).toHaveBeenLastCalledWith("ser", expect.any(AbortSignal));
    });

    it("caps a huge Retry-After at 120 s", async () => {
      apiMock.suggestCategory.mockRejectedValueOnce(limited(86_400));
      const { name } = setup();
      type(name, "mleko");
      await settle(400);
      expect(getSuggestPausedUntil() - Date.now()).toBeLessThanOrEqual(120_000);
      expect(getSuggestPausedUntil() - Date.now()).toBeGreaterThan(110_000);

      type(name, "ser");
      await settle(100_000);
      expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
      await settle(21_000);
      expect(apiMock.suggestCategory).toHaveBeenCalledTimes(2);
    });

    it("is cleared together with the query cache (logout, instance switch)", async () => {
      apiMock.suggestCategory.mockRejectedValueOnce(limited(60));
      const client = createTestQueryClient();
      mount(client);
      type(screen.getByLabelText("Product name"), "mleko");
      await settle(400);
      expect(getSuggestPausedUntil()).toBeGreaterThan(Date.now());
      act(() => client.clear());
      expect(getSuggestPausedUntil()).toBe(0);
    });
  });

  it("403 and network errors: silent, no loop, adding still works", async () => {
    apiMock.suggestCategory.mockRejectedValueOnce(new ApiError({ status: 403, message: "Forbidden" }));
    const { name, onAdd } = setup();
    type(name, "mleko");
    await settle(400);
    expect(screen.getByRole("status")).toHaveTextContent("");
    type(name, "ser");
    await tick(3000);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.submit(name.closest("form"));
    });
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("network error: no message and no retry storm", async () => {
    apiMock.suggestCategory.mockRejectedValue(new ApiError({ status: 0, code: "network_error", message: "offline" }));
    const { name, category } = setup();
    type(name, "mleko");
    await tick(3000);
    expect(apiMock.suggestCategory).toHaveBeenCalledTimes(1);
    expect(category).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("an unknown category from the server is ignored (allowlist)", async () => {
    apiMock.suggestCategory.mockResolvedValue(answer("<img src=x onerror=alert(1)>"));
    const { name, category } = setup();
    type(name, "mleko");
    await settle(400);
    expect(category).toHaveValue("");
  });

  it("has no axe violations with a suggestion shown", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { container, name } = setup();
    type(name, "mleko");
    await settle(400);
    vi.useRealTimers();
    expect(await axeComponent(container)).toHaveNoViolations();
  });
});

describe("adding the next product while the previous one is being saved", () => {
  it("empties the form at once and sends both", async () => {
    const onAdd = vi.fn(() => new Promise(() => {}));
    const { name } = setup(onAdd);
    type(name, "mleko");
    fireEvent.submit(name.closest("form"));
    expect(name).toHaveValue("");
    type(name, "chleb");
    await tick(0);
    expect(name).toHaveValue("chleb");
    fireEvent.submit(name.closest("form"));
    expect(onAdd.mock.calls.map(([product]) => product.name)).toEqual(["mleko", "chleb"]);
  });

  it("gives the text back after a failure, or names it when the next one is being typed", async () => {
    const rejects = [];
    const onAdd = vi.fn(() => new Promise((_, reject) => rejects.push(reject)));
    const { name } = setup(onAdd);
    type(name, "mleko");
    fireEvent.submit(name.closest("form"));
    await act(async () => rejects[0](new Error("offline")));
    expect(name).toHaveValue("mleko");

    fireEvent.submit(name.closest("form"));
    type(name, "chleb");
    await act(async () => rejects[1](new Error("offline")));
    expect(name).toHaveValue("chleb");
    expect(screen.getByRole("alert")).toHaveTextContent("Not added: mleko");
  });
});
