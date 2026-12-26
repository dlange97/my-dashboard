import { localParts, toInstant } from "../utils/eventTime";

describe("event time", () => {
  it("round-trips local form values through an instant with a zone", () => {
    const sent = toInstant("2030-06-10", "10:30");
    expect(sent).toMatch(/Z$/);
    expect(localParts(sent)).toEqual({ date: "2030-06-10", time: "10:30" });
  });

  it("shows a stored instant in local time", () => {
    const at = new Date("2030-06-10T10:00:00+00:00");
    expect(localParts("2030-06-10T10:00:00+00:00").time).toBe(
      `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`,
    );
    expect(localParts(null)).toEqual({ date: "", time: "" });
  });

  it("leaves unreadable input for the server to reject", () => {
    expect(toInstant("tomorrow", "10:00")).toBe("tomorrowT10:00:00");
    expect(toInstant("2030-13-01", "10:00")).toBe("2030-13-01T10:00:00");
  });
});
