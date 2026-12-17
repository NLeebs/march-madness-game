import "@testing-library/jest-dom/vitest";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { supabase } from "@/infrastructure/db/supabaseClient";
import { NavigationBar } from "@/src/components/General/NavigationBar";
import { noteDeliberateSignOut } from "@/src/utils/endExpiredSession";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/src/hooks", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/src/utils/endExpiredSession", () => ({ noteDeliberateSignOut: vi.fn() }));
vi.mock("@/src/components", () => ({
  BasketballSVG: () => null,
  Button: ({ text, onClick }: { text: React.ReactNode; onClick: () => void }) => (
    <button onClick={onClick}>{text}</button>
  ),
  Dialog: () => null,
  UserAuthentication: () => null,
}));

describe("NavigationBar logout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error: null });
  });

  it("marks the sign-out as deliberate before it signs out, so in-flight 401s show no session-ended toast", async () => {
    render(<NavigationBar />);

    fireEvent.click(screen.getByText("Logout"));

    await waitFor(() => expect(supabase.auth.signOut).toHaveBeenCalled());
    expect(noteDeliberateSignOut).toHaveBeenCalled();
    expect(vi.mocked(noteDeliberateSignOut).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(supabase.auth.signOut).mock.invocationCallOrder[0],
    );
  });
});
