import { describe, it, expect } from "vitest";
import uiStateSlice from "@/store/uiStateSlice";

describe("uiStateSlice", () => {
  it("initial uiState holds no window size", () => {
    expect(uiStateSlice.reducer(undefined, { type: "init" })).toEqual({
      isRecapDialogOpen: false,
      selectedRound: 1,
    });
  });
});
