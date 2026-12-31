// L0: one pattern for invisible refreshes: the loading UI only on the first load, background refreshes keep
// the data (and the form the user is typing in), errors in the background are not shown.
import React, { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useLiveResource } from "../../live/useLiveResource";
import { invalidateLive, __resetLiveBusForTests } from "../../live/liveBus";

type Item = { id: number; text: string };

let renders = 0;
function Row({ item }: { item: Item }) {
  renders += 1;
  return <Text>{item.text}</Text>;
}
const MemoRow = React.memo(Row);

function Screen({ fetch }: { fetch: () => Promise<Item[]> }) {
  const res = useLiveResource<Item[]>({ keys: ["things"], fetch });
  const [draft, setDraft] = useState("");
  if (res.initialLoading) return <Text>Loading…</Text>;
  if (res.data === undefined) return <Text>Error</Text>;
  return (
    <View>
      <TextInput testID="draft" value={draft} onChangeText={setDraft} />
      {res.refreshing && <Text>pulling</Text>}
      {res.data.map((item) => (
        <MemoRow key={item.id} item={item} />
      ))}
      <Text testID="pull" onPress={() => void res.refresh()}>
        pull
      </Text>
    </View>
  );
}

const flush = () => act(async () => {
  await new Promise((r) => setTimeout(r, 0));
});

beforeEach(() => {
  __resetLiveBusForTests();
  renders = 0;
});

it("shows the loading UI only on the first load; a background refresh updates in place", async () => {
  let first: (v: Item[]) => void = () => {};
  const fetch = jest.fn().mockImplementationOnce(() => new Promise<Item[]>((r) => (first = r)));
  await render(<Screen fetch={fetch} />);
  expect(screen.getByText("Loading…")).toBeTruthy();
  await act(async () => {
    first([{ id: 1, text: "one" }, { id: 2, text: "two" }]);
  });
  expect(screen.getByText("one")).toBeTruthy();

  let resolve: (v: Item[]) => void = () => {};
  fetch.mockImplementationOnce(() => new Promise<Item[]>((r) => (resolve = r)));
  await act(async () => {
    invalidateLive(["things"]);
  });
  // while the refresh runs: the old data, no loading UI, no pull indicator
  expect(screen.queryByText("Loading…")).toBeNull();
  expect(screen.queryByText("pulling")).toBeNull();
  expect(screen.getByText("one")).toBeTruthy();
  const rendersBefore = renders;
  await act(async () => {
    resolve([{ id: 1, text: "one" }, { id: 2, text: "TWO" }]);
  });
  expect(screen.getByText("TWO")).toBeTruthy();
  expect(renders - rendersBefore).toBe(1); // only the changed row re-rendered
});

it("does not reset what the user is typing", async () => {
  const fetch = jest.fn().mockResolvedValue([{ id: 1, text: "one" }]);
  await render(<Screen fetch={fetch} />);
  await flush();
  await fireEvent.changeText(screen.getByTestId("draft"), "half-typed");
  fetch.mockResolvedValue([{ id: 1, text: "one" }, { id: 2, text: "new" }]);
  await act(async () => {
    invalidateLive(["things"]);
  });
  await flush();
  expect(screen.getByText("new")).toBeTruthy();
  expect(screen.getByTestId("draft").props.value).toBe("half-typed");
});

it("keeps the data when a background refresh fails; the error shows only without data", async () => {
  const fetch = jest.fn().mockResolvedValueOnce([{ id: 1, text: "one" }]).mockRejectedValueOnce(new Error("offline"));
  await render(<Screen fetch={fetch} />);
  await flush();
  await act(async () => {
    invalidateLive(["things"]);
  });
  await flush();
  expect(screen.getByText("one")).toBeTruthy();
  expect(screen.queryByText("Error")).toBeNull();

  const failing = jest.fn().mockRejectedValue(new Error("down"));
  await render(<Screen fetch={failing} />);
  await flush();
  expect(screen.getByText("Error")).toBeTruthy();
});

it("pull-to-refresh is the only visible refresh; refreshes during a fetch collapse into one more", async () => {
  let resolve: (v: Item[]) => void = () => {};
  const fetch = jest.fn().mockResolvedValueOnce([{ id: 1, text: "one" }]);
  await render(<Screen fetch={fetch} />);
  await flush();
  fetch.mockImplementation(() => new Promise<Item[]>((r) => (resolve = r)));
  await act(async () => {
    await fireEvent.press(screen.getByTestId("pull"));
  });
  expect(screen.getByText("pulling")).toBeTruthy();
  await act(async () => {
    invalidateLive(["things"]);
    invalidateLive(["things"]);
  });
  expect(fetch).toHaveBeenCalledTimes(2); // first load + the pull; the two invalidations wait
  await act(async () => {
    resolve([{ id: 1, text: "one" }]);
  });
  await flush();
  expect(fetch).toHaveBeenCalledTimes(3); // one follow-up for both invalidations
  await act(async () => {
    resolve([{ id: 1, text: "one" }]);
  });
  expect(screen.queryByText("pulling")).toBeNull();
});
