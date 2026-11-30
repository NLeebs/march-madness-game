import { describe, it, expect } from "vitest";
import uiStateSlice from "@/store/uiStateSlice";

describe("uiStateSlice", () => {
  it("initial uiState has screenWidth 0 and screenHeight 0", () => {
    expect(uiStateSlice.reducer(undefined, { type: "init" })).toEqual({
      isRecapDialogOpen: false,
      selectedRound: 1,
      screenWidth: 0,
      screenHeight: 0,
    });
  });
});
