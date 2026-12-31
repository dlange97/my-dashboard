// L0: a field over a server value: a refresh never overwrites the user's typing; a clean field follows.
import React from "react";
import { Text, TextInput, View } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useDraftField } from "../../live/useDraftField";

function Field({ server }: { server: string }) {
  const field = useDraftField(server);
  return (
    <View>
      <TextInput testID="field" value={field.value} onChangeText={field.setValue} onFocus={field.onFocus} onBlur={field.onBlur} />
      {field.changedElsewhere && <Text>changed elsewhere</Text>}
      <Text testID="settle" onPress={() => field.settle(field.value)}>
        save
      </Text>
    </View>
  );
}

it("a clean field shows the new server value in place", async () => {
  const { rerender } = await render(<Field server="a" />);
  await rerender(<Field server="b" />);
  expect(screen.getByTestId("field").props.value).toBe("b");
  expect(screen.queryByText("changed elsewhere")).toBeNull();
});

it("a focused or edited field keeps the draft and shows the notice; after saving it follows again", async () => {
  const { rerender } = await render(<Field server="a" />);
  await fireEvent(screen.getByTestId("field"), "focus");
  await rerender(<Field server="b" />);
  expect(screen.getByTestId("field").props.value).toBe("a");
  expect(screen.getByText("changed elsewhere")).toBeTruthy();

  await fireEvent.changeText(screen.getByTestId("field"), "mine");
  await fireEvent(screen.getByTestId("field"), "blur");
  await rerender(<Field server="c" />);
  expect(screen.getByTestId("field").props.value).toBe("mine"); // edited, not saved: kept

  await fireEvent.press(screen.getByTestId("settle"));
  await rerender(<Field server="mine" />);
  expect(screen.queryByText("changed elsewhere")).toBeNull();
  await rerender(<Field server="d" />);
  expect(screen.getByTestId("field").props.value).toBe("d");
});
