import { TournamentRound } from "@/types";
import { createSlice, PayloadAction } from "@reduxjs/toolkit";

interface SelectRoundPayload {
  newRound: TournamentRound;
}

interface UiState {
  isRecapDialogOpen: boolean;
  selectedRound: TournamentRound;
}

const initalState: UiState = {
  isRecapDialogOpen: false,
  selectedRound: 1,
};

const uiStateSlice = createSlice({
  name: "uiState",
  initialState: initalState,
  reducers: {
    restartGame(state) {
      state.isRecapDialogOpen = false;
      state.selectedRound = 1;
    },
    toggleRecapDialog(state) {
      state.isRecapDialogOpen = !state.isRecapDialogOpen;
    },
    selectRound(state, action: PayloadAction<SelectRoundPayload>) {
      state.selectedRound = action.payload.newRound;
    },
  },
});

export const uiStateActions = uiStateSlice.actions;
export default uiStateSlice;
